from concurrent.futures import Future
import os
from pathlib import Path
import struct
from time import monotonic, sleep

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.depth_estimation import DepthEstimator, DepthUnavailable, colorize, validate_map
from app.depth_pipeline import DepthCapture, augment_result
from app.depth_scoring import (
    JOINTS, JointSmoother, MIRROR, compare_joints, fuse, order, sample_joints, sequence_score,
)
from app.live_depth import LiveDepth, TTL, reference_policy
from app.main import create_app


ASSETS = Path(__file__).resolve().parents[2] / "test_data"
real_depth = pytest.mark.skipif(os.getenv("POSEPLAY_DEPTH_INTEGRATION") != "1",
                                reason="Set POSEPLAY_DEPTH_INTEGRATION=1 with optional deps and weights prepared")


def joints(values, quality=0.95):
    return [
        dict(relative=value, raw=value, valid=value is not None,
             quality=quality if value is not None else 0, reason=None)
        for value in values
    ]


def test_lazy_missing_weights_and_map_contract(tmp_path):
    model = DepthEstimator(tmp_path)
    assert model.model is None
    with pytest.raises(DepthUnavailable, match="深度模型尚未准备"):
        model.estimate(np.zeros((12, 8, 3), np.uint8), 0)
    assert model.model is None
    for bad in (np.full((3, 4), np.nan), np.full((3, 4), -1), np.ones((4, 3))):
        with pytest.raises(DepthUnavailable):
            validate_map(bad, (3, 4))
    assert colorize(np.ones((3, 4), np.float32)).shape == (3, 4, 3)


def test_neighborhood_sampling_affine_invariance_boundaries_and_occlusion():
    depth = np.broadcast_to(np.linspace(5, 15, 100, dtype=np.float32), (70, 100)).copy()
    pose = np.zeros((33, 3))
    pose[JOINTS, :2] = [[0.3, 0.4], [0.7, 0.4], [0.12, 0.6], [0.9, 0.6], [0, 0.8], [1, 0.8]]
    confidence = np.ones(33)
    mask = np.ones(depth.shape, np.float32)
    # An isolated unmasked pixel cannot replace the local foreground median.
    depth[28, 30] = 1e3
    first = sample_joints(depth, pose, confidence, mask)
    second = sample_joints(depth * 4 + 31, pose, confidence, mask)
    assert all(row["valid"] for row in first)
    assert first[0]["raw"] < 10
    assert [p["relative"] for p in first] == pytest.approx([p["relative"] for p in second], abs=1e-6)
    assert first[4]["relative"] < first[5]["relative"]
    # Boundary, low landmark confidence and masked-out arm all become explicit gaps.
    pose[15, 0] = -0.01
    confidence[16] = 0.2
    mask[36:48, 6:20] = 0
    bad = sample_joints(depth, pose, confidence, mask)
    assert [p["valid"] for p in bad] == [True, True, False, True, False, False]
    assert all(p["relative"] is None for p in (bad[2], bad[4], bad[5]))
    mask[:] = 1
    assert not any(p["valid"] for p in sample_joints(np.ones_like(depth), pose, confidence, mask))
    depth[39:43, 85:94:2] = 80
    assert not sample_joints(depth, pose, confidence, mask)[3]["valid"]


def test_scoring_mirror_orders_feedback_and_fusion():
    r = joints([-0.01, 0.01, 0.25, -0.25, 0.5, -0.5])
    a = [r[i] for i in MIRROR]
    assert order(-0.1) == order(0.01) == 0
    assert order(0.11) == 1 and order(-0.11) == -1
    assert compare_joints(r, a, mirror=True)["score"] == pytest.approx(100)
    comparison = compare_joints(r, a, details=True)
    assert comparison["score"] < 70
    assert comparison["feedback"] and comparison["joints"][4]["suggestion"]
    weak = compare_joints(r, joints([p["relative"] for p in a], 0.1), details=True)
    assert not weak["feedback"] and all(not p["suggestion"] for p in weak["joints"])
    assert compare_joints(r, joints([0, 0, None, None, None, None]))["score"] is None
    assert fuse(80, 100, 0.5, 0.2, 0.8) == pytest.approx((84, 0.1))
    assert fuse(80, 50, 0.5, 0.2, 0.8) == pytest.approx((80, 0.1))
    assert fuse(80, 0, 0.5, 0.2, 0.8) == pytest.approx((76, 0.1))
    assert fuse(99, 100, 1, 0.3) == pytest.approx((100, 0.3))
    assert fuse(80, None, 0.9, 0.3) == (80, 0)


def test_direction_assistance_tracks_wrist_order_instead_of_passive_joints():
    reference = joints([0, 0, 0.2, -0.2, 0.6, 0.2])
    # Errors at passive elbows must have less effect than reversing both wrists.
    correct = joints([0, 0, -0.2, 0.2, 0.6, 0.2])
    reversed_wrists = joints([0, 0, 0.2, -0.2, 0.2, 0.6])
    assert compare_joints(reference, correct)["score"] == pytest.approx(100)
    assert compare_joints(reference, reversed_wrists)["score"] < 50
    assert compare_joints(joints([0] * 6), correct)["score"] is None

    missing_wrists = joints([0, 0, 0.2, -0.2, None, None])
    score, coverage, quality = sequence_score(
        [reference] * 4, [correct, missing_wrists, missing_wrists, None], [[0], [1], [2], [3]],
        False,
    )
    assert score is None and quality < 0.30
    assert coverage == pytest.approx(7 / 12)


def test_temporal_filter_resets_missing_and_keeps_large_changes():
    smooth = JointSmoother()
    smooth.update(joints([0] * 6), 0)
    assert 0 < smooth.update(joints([0.1] * 6), 0.07)[0]["relative"] < 0.1
    assert smooth.update(joints([None] * 6), 0.14)[0]["relative"] is None
    assert smooth.update(joints([0.12] * 6), 0.21)[0]["relative"] == 0.12
    assert smooth.update(joints([0.8] * 6), 0.28)[0]["relative"] == 0.8
    assert smooth.update(joints([0.9] * 6), 0.9)[0]["relative"] == 0.9


def test_cached_scores_use_dtw_and_preview_pairs_follow_current_mode(tmp_path):
    def make(values):
        capture = DepthCapture(tmp_path)
        for i, value in enumerate(values):
            capture.frames.append(dict(timestamp=float(i), joints=joints([0, 0, value, -value, value, -value]),
                                       image=True, inference_ms=3))
        return capture

    depth = {"reference": make([1, -1]), "attempt": make([1, 1, -1])}
    result = dict(scores={"body": 83.0}, completion={"body": 1.0},
                  timeline=[dict(reference_time=0, attempt_time=0), dict(reference_time=1, attempt_time=2)])
    analysis = augment_result(result, depth, [[0, 1], [2]], ([0, 1], [0, 1, 2]), 0.15, False, "abc")
    assert analysis["score"] == pytest.approx(100)
    assert analysis["pairs"]["1:1"]["score"] < analysis["pairs"]["1:2"]["score"]
    assert analysis["frames"]["attempt"][2]["image"] == "/api/depth/abc/attempt/2"
    assert result["scores"] == {"body": 83.0}
    depth["attempt"].stop("test error")
    degraded = augment_result(result, depth, [[0, 1], [2]], ([0, 1], [0, 1, 2]), 0.15, False)
    assert degraded["score"] is None and degraded["fused"] == 83.0
    assert degraded["effective_weight"] == 0 and degraded["reason"] == "test error"


def test_live_never_queues_more_than_one_and_discards_expired_result(monkeypatch):
    from app import live_depth
    ticks = [10.0]
    monkeypatch.setattr(live_depth, "perf_counter", lambda: ticks[0])

    class Worker:
        tasks = []

        def submit(self, *args):
            future = Future()
            self.tasks.append(future)
            return future

    worker = Worker()
    live = LiveDepth(worker, [{"timestamp": 0, "status": "valid"}], 5, False, 0.15)
    assert live.update(None, 0, {}, 80)["status"] == "pending"
    ticks[0] += 0.22
    live.update(None, 0.22, {}, 80)
    assert len(worker.tasks) == 1
    worker.tasks[0].set_result(dict(status="available", source_time=0, submitted=10, inference_ms=60))
    ticks[0] += 0.01
    assert live.update(None, 0.23, {}, 80)["status"] == "available"
    assert len(worker.tasks) == 2
    ticks[0] = 10 + TTL + 0.01
    assert live.update(None, TTL + 0.01, {}, 80)["status"] == "pending"
    live.close()
    assert worker.tasks[1].cancelled()


def test_live_reference_policy_ignores_warmup_and_degrades_for_slow_cpu():
    capture = DepthCapture()
    capture.frames = [dict(status="valid", inference_ms=elapsed) for elapsed in (600, 65, 68, 62)]
    rate, reason = reference_policy(capture, 4)
    assert rate == 4 and reason is None
    capture.frames[-1]["inference_ms"] = 450
    rate, reason = reference_policy(capture, 4)
    assert rate == 0 and "实时" in reason


@real_depth
def test_real_small_weights_finite_spatial_and_color_consistent():
    image = cv2.imread(str(ASSETS / "pose.jpg"))
    image = cv2.resize(image, (240, 160))
    model = DepthEstimator()
    first, second = list(model.estimate_many([(0.1, image), (0.2, image)]))
    rgb = model.estimate(cv2.cvtColor(image, cv2.COLOR_BGR2RGB), 0.3, rgb=True)
    assert first.values.shape == image.shape[:2]
    assert first.values.dtype == np.float32 and np.isfinite(first.values).all()
    assert np.ptp(first.values) > 0.05 and first.inference_ms > 0
    assert np.median(first.values[82:96, 115:125]) > np.median(first.values[20:35, 115:125])
    assert second.timestamp == 0.2 and rgb.timestamp == 0.3
    np.testing.assert_allclose(first.values, second.values)
    np.testing.assert_allclose(first.values, rgb.values)


def upload(client, **settings):
    clip = ASSETS / "pose.mp4"
    with clip.open("rb") as r, clip.open("rb") as a:
        response = client.post("/api/compare", data=dict(mode="body", **settings),
                               files={"reference": (clip.name, r), "attempt": (clip.name, a)})
    assert response.status_code == 200, response.text
    ident = response.json()["id"]
    deadline = monotonic() + 180
    while monotonic() < deadline:
        job = client.get(f"/api/jobs/{ident}").json()
        if job["status"] not in ("queued", "processing"):
            break
        sleep(0.15)
    assert job["status"] == "completed", job
    return ident, client.get(f"/api/results/{ident}").json()


@real_depth
def test_real_depth_upload_dtw_preview_cache_and_baseline_identity(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        _, baseline = upload(client, depth="false")
        ident, enabled = upload(client, depth="true")
        assert "depth" not in baseline
        for field in ("scores", "timeline", "quality", "completion"):
            assert enabled[field] == baseline[field]
        depth = enabled["depth"]
        assert depth["status"] == "available", depth["reason"]
        assert depth["score"] >= 95 and depth["effective_weight"] > 0
        assert depth["performance"]["reference"]["median_ms"] > 0
        frames = depth["frames"]["reference"]
        row = frames[6]
        preview = client.get(row["image"])
        assert preview.status_code == 200 and preview.headers["content-type"] == "image/webp"
        with np.load(tmp_path / ident / "depth/reference/6.npz") as raw:
            assert raw["timestamp"] == row["timestamp"]
            assert raw["depth"].shape == (row["height"], row["width"])
            assert np.isfinite(raw["depth"]).all()
        assert client.get(f"/api/depth/{ident}/reference/9999").status_code == 404
        assert client.delete(f"/api/jobs/{ident}").status_code == 200
        assert client.get(row["image"]).status_code == 404


@pytest.mark.skipif(os.getenv("POSEPLAY_INTEGRATION") != "1", reason="Requires MediaPipe models and test assets")
def test_failed_depth_branch_preserves_original_result(tmp_path, monkeypatch):
    def fail(*args, **kwargs):
        raise DepthUnavailable("模型准备失败")

    monkeypatch.setattr(DepthEstimator, "estimate", fail)
    with TestClient(create_app(tmp_path)) as client:
        _, enabled = upload(client)
        _, disabled = upload(client, depth="false")
        assert "depth" not in disabled
        depth = enabled["depth"]
        assert depth["status"] == "unavailable" and depth["reason"] == "模型准备失败"
        assert depth["fused"] == enabled["scores"]["body"] and depth["effective_weight"] == 0
        assert enabled["scores"]["total"] > 95


@pytest.mark.skipif(os.getenv("POSEPLAY_DEPTH_LIVE_INTEGRATION") != "1",
                    reason="Requires a fast depth configuration, e.g. CUDA or CPU input size 224")
def test_real_live_depth_result_is_bounded_and_keeps_pose_scores(tmp_path):
    fallback = os.getenv("POSEPLAY_DEPTH_LIVE_EXPECT_FALLBACK") == "1"
    with TestClient(create_app(tmp_path)) as client, (ASSETS / "pose.mp4").open("rb") as clip:
        response = client.post("/api/live/references", data={"mode": "body", "depth": "true"},
                               files={"reference": ("pose.mp4", clip)})
        assert response.status_code == 200
        ident = response.json()["id"]
        deadline = monotonic() + 60
        while monotonic() < deadline:
            job = client.get(f"/api/jobs/{ident}").json()
            if job["status"] not in ("queued", "processing"):
                break
            sleep(0.12)
        assert job["status"] == "ready", job
        assert (job["depth_hz"] == 0) == fallback, job
        image = cv2.imread(str(ASSETS / "pose.jpg"))
        if max(image.shape[:2]) > 480:
            from app.depth_estimation import resize_image
            image = resize_image(image, 480)
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 85])
        assert ok
        scores = []
        with client.websocket_connect(f"/api/live/{ident}") as socket:
            assert socket.receive_json()["type"] == "ready"
            begin = monotonic()
            for index in range(4 if fallback else 35):
                now = index * 0.1
                socket.send_bytes(struct.pack(">d", now) + jpeg.tobytes())
                packet = socket.receive_json()
                scores.append(packet)
                sleep(0.075)
            wall_time = monotonic() - begin
        assert any(packet["scores"]["body"] is not None for packet in scores)
        if fallback:
            assert all(packet["depth"]["status"] == "unavailable" for packet in scores)
            assert all(packet["depth"]["reason"] for packet in scores)
            return
        depth = [packet["depth"] for packet in scores if packet["depth"]["status"] == "available"]
        assert depth
        assert all(0 < row["expires_in_ms"] <= 350 for row in depth)
        assert all(abs(row["reference_time"] - row["source_time"]) <= 0.25 for row in depth)
        assert all("image" not in row for row in depth)
        unique = {row["source_time"]: row for row in depth}
        print(f"Live depth: {len(unique)} unique samples in {wall_time:.2f} s "
              f"(target {job['depth_hz']:.1f} Hz), "
              f"median {np.median([row['inference_ms'] for row in unique.values()]):.2f} ms.")


def test_depth_is_on_by_default_for_upload_and_live_reference(tmp_path):
    """Upload and live APIs enable depth by default; explicit false disables it."""
    schema = create_app(tmp_path).openapi()
    for route in ("/api/compare", "/api/live/references"):
        body = schema["paths"][route]["post"]["requestBody"]["content"]["multipart/form-data"]["schema"]
        name = body["$ref"].rsplit("/", 1)[-1]
        settings = schema["components"]["schemas"][name]["properties"]
        assert settings["depth"]["default"] is True
        assert settings["depth_weight"]["default"] == 0.15
