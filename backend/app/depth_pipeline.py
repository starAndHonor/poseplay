"""Optional depth observation and cache, decoupled from pose and DTW scores."""

import logging
import os
from time import perf_counter

import cv2
import numpy as np

from app.depth_estimation import DepthUnavailable, colorize, estimator, resize_image
from app.depth_scoring import (
    DEPTH_SCORING_VERSION, JointSmoother, fuse, replay_pairs, sample_joints, sequence_score,
)


log = logging.getLogger("poseplay.depth")


def estimate_joints(frame, time, pose, *, live=False, model=estimator):
    # Keep raw map storage bounded independently of video resolution.
    depth = model.estimate(resize_image(frame, 384 if live else 480), time, blocking=not live)
    if depth is None:
        return None, None
    return depth, sample_joints(depth.values, pose["pose_image"], pose["visibility"], pose.get("foreground"))


class DepthCapture:
    def __init__(self, path=None, *, hz=None, model=estimator):
        self.path = path
        self.hz = hz
        self.model = model
        self.smoother = JointSmoother()
        self.frames = []
        self.error = None
        self.last_time = -float("inf")
        self.elapsed = 0.0

    def stop(self, reason):
        self.error = reason

    def capture(self, image, time, pose):
        index = len(self.frames)
        row = dict(timestamp=float(time), joints=None, image=False, inference_ms=None, status="missing")
        self.frames.append(row)
        if self.error:
            row.update(status="unavailable", reason=self.error)
            return
        if self.hz and time + 1e-6 < self.last_time + 1 / self.hz:
            row.update(status="unsampled")
            return
        if self.elapsed > 180:
            self.stop("深度处理超过每段视频的 180 秒预算。")
            row.update(status="unavailable", reason=self.error)
            return
        self.last_time = time
        begin = perf_counter()
        try:
            depth, joints = estimate_joints(image, time, pose, model=self.model)
            joints = self.smoother.update(joints, time)
            self.metadata = dict(model=depth.model, revision=depth.revision, device=depth.device)
            row.update(joints=joints, inference_ms=round(depth.inference_ms, 2),
                       status="valid" if sum(p["valid"] for p in joints) >= 4 else "low_quality",
                       width=depth.values.shape[1], height=depth.values.shape[0])
            if self.path is not None:
                self.path.mkdir(exist_ok=True, parents=True)
                stem = self.path / str(index)
                raw = stem.with_suffix(".npz")
                preview = stem.with_suffix(".webp")
                np.savez_compressed(raw, depth=depth.values, timestamp=depth.timestamp)
                ok, encoded = cv2.imencode(".webp", colorize(depth.values), [cv2.IMWRITE_WEBP_QUALITY, 84])
                if not ok:
                    raise DepthUnavailable("无法编码深度预览。")
                preview.write_bytes(encoded.tobytes())
                row["image"] = True
        except DepthUnavailable as exc:
            self.stop(str(exc))
            row.update(status="unavailable", reason=self.error)
        except Exception:
            log.exception("Depth capture failed")
            self.stop("深度推理或缓存失败，可查看服务日志。")
            row.update(status="unavailable", reason=self.error)
        finally:
            self.elapsed += perf_counter() - begin

    def joints(self):
        return [row["joints"] for row in self.frames]

    def summary(self):
        times = [row["inference_ms"] for row in self.frames if row["inference_ms"] is not None]
        return dict(
            **getattr(self, "metadata", {}),
            frames=len(times), elapsed_seconds=round(self.elapsed, 3),
            median_ms=round(float(np.median(times)), 2) if times else None,
            p95_ms=round(float(np.percentile(times, 95)), 2) if times else None,
            reason=self.error,
        )


def augment_result(result, depth, groups, times, weight, mirror, job_id=None):
    reference, attempt = (depth[role].joints() for role in ("reference", "attempt"))
    score, coverage, quality = sequence_score(reference, attempt, groups, mirror)
    reason = next((capture.error for capture in depth.values() if capture.error), None)
    if reason:
        score = None
    if score is None and reason is None:
        reason = "可用于前后方向比较的关节深度不足。"
    body = result["scores"]["body"]
    fused, effective = fuse(body, score, quality, weight, result["completion"]["body"])
    series = {}
    for role, capture in depth.items():
        series[role] = [
            {**row, "image": f"/api/depth/{job_id}/{role}/{i}" if row["image"] and job_id else None}
            for i, row in enumerate(capture.frames)
        ]
    return dict(
        version=1, scoring_version=DEPTH_SCORING_VERSION,
        status="available" if score is not None else "unavailable", reason=reason,
        body=body, score=round(score, 2) if score is not None else None,
        fused=round(fused, 2), coverage=round(coverage, 4), quality=round(quality, 4),
        weight=weight, effective_weight=round(effective, 4),
        performance={role: capture.summary() for role, capture in depth.items()},
        frames=series, pairs=replay_pairs(reference, attempt, times, result["timeline"], mirror),
    )


def live_hz():
    try:
        return min(5.0, max(0.0, float(os.getenv("POSEPLAY_LIVE_DEPTH_HZ", "4"))))
    except ValueError:
        return 0.0
