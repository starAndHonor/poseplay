"""Single in-flight provisional depth score, isolated from the pose worker."""

import logging
from time import perf_counter

import numpy as np

from app.depth_estimation import DepthUnavailable
from app.depth_pipeline import estimate_joints
from app.depth_scoring import (
    DEPTH_SCORING_VERSION, MIN_COVERAGE, MIN_QUALITY, JointSmoother, compare_joints, fuse,
)


log = logging.getLogger("poseplay.live_depth")
TTL = 0.35


def reference_policy(capture, hz):
    if capture.error:
        return 0.0, capture.error
    times = [row["inference_ms"] for row in capture.frames if row["inference_ms"] is not None]
    if len(times) < 3 or sum(row["status"] == "valid" for row in capture.frames) < 3:
        return 0.0, "参考深度样本不足。"
    p95 = float(np.percentile(times[1:], 95)) / 1000
    if p95 >= 0.30:
        return 0.0, "本机深度推理较慢，实时阶段使用原有评分，录制完成后计算深度。"
    return min(hz, 0.7 / max(0.001, p95)), None


class LiveDepth:
    def __init__(self, executor, reference, hz, mirror, weight):
        self.executor = executor
        rows = [row for row in reference if row["status"] == "valid"]
        self.reference = rows
        self.times = np.array([row["timestamp"] for row in rows])
        self.hz = hz
        self.mirror = mirror
        self.weight = weight
        self.pending = None
        self.latest = None
        self.last_submission = -float("inf")
        self.error = None
        self.smoother = JointSmoother()
        self.slow_samples = 0

    def _score(self, image, time, pose, body, submitted):
        index = int(np.argmin(abs(self.times - time)))
        ref = self.reference[index]
        if abs(ref["timestamp"] - time) > 0.25:
            return None
        depth, joints = estimate_joints(image, time, pose, live=True)
        if depth is None:
            return None
        joints = self.smoother.update(joints, time)
        pair = compare_joints(ref["joints"], joints, self.mirror)
        score = pair["score"] if pair["coverage"] >= MIN_COVERAGE and pair["quality"] >= MIN_QUALITY else None
        fused, effective = fuse(body, score, pair["quality"], self.weight)
        return dict(status="available" if score is not None else "low_quality",
                    scoring_version=DEPTH_SCORING_VERSION,
                    score=round(score, 2) if score is not None else None,
                    body=body, fused=round(fused, 2), effective_weight=round(effective, 4),
                    source_time=time, reference_time=ref["timestamp"], ttl_seconds=TTL,
                    inference_ms=round(depth.inference_ms, 2), submitted=submitted)

    def update(self, image, time, pose, body):
        now = perf_counter()
        if self.pending is not None and self.pending.done():
            try:
                result = self.pending.result()
                if result is not None:
                    self.latest = result
                    # Preserve room for pose tracking if inference becomes slower mid-session.
                    self.hz = min(self.hz, 0.7 / max(0.001, result["inference_ms"] / 1000))
                    self.slow_samples = self.slow_samples + 1 if result["inference_ms"] >= 300 else 0
                    if self.slow_samples >= 3:
                        self.error = "近期深度推理过慢，实时阶段使用原有评分。"
            except DepthUnavailable as exc:
                self.error = str(exc)
            except Exception:
                log.exception("Live depth inference failed")
                self.error = "实时深度推理失败。"
            self.pending = None
        if self.error:
            return dict(status="unavailable", reason=self.error)
        if (self.pending is None and body is not None and self.reference
                and now >= self.last_submission + 1 / self.hz):
            self.pending = self.executor.submit(self._score, image, time, pose, body, now)
            self.last_submission = now
        latest = self.latest
        if latest is not None and (time - latest["source_time"] >= TTL or now - latest["submitted"] >= TTL):
            self.latest = latest = None
        if latest is None:
            return dict(status="pending")
        remaining = TTL - max(time - latest["source_time"], now - latest["submitted"])
        return {**{key: value for key, value in latest.items() if key != "submitted"},
                "expires_in_ms": max(0, round(1000 * remaining))}

    def close(self):
        if self.pending is not None:
            self.pending.cancel()
