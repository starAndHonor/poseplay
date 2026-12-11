import os
import shutil
import struct
import subprocess
import time
from pathlib import Path
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app.main import create_app
from app.live import decode_packet, normalize_recording


def test_packet_size_time_and_dimensions_are_bounded():
    _, jpeg = cv2.imencode(".jpg", np.zeros((240, 320, 3), np.uint8))
    t, frame = decode_packet(struct.pack(">d", 0.5) + jpeg.tobytes(), 0, 4)
    assert t == 0.5 and frame.shape == (240, 320, 3)
    for packet in [
        b"bad",
        struct.pack(">d", float("nan")) + jpeg.tobytes(),
        struct.pack(">d", 0.1) + jpeg.tobytes(),
        b"x" * 260000,
    ]:
        with pytest.raises(ValueError):
            decode_packet(packet, 0.2, 4)


def test_live_reference_corrupt_video_has_clear_rejection(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        r = c.post(
            "/api/live/references",
            data={"mode": "combined"},
            files={"reference": ("bad.mp4", b"bad")},
        )
        assert r.status_code == 200
        for _ in range(100):
            j = c.get("/api/jobs/" + r.json()["id"]).json()
            if j["status"] not in ("queued", "processing"):
                break
            time.sleep(0.02)
        assert j["status"] == "rejected" and "解码" in j["error"]


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="FFmpeg required")
def test_streamed_webm_without_duration_is_normalized(tmp_path):
    webm = tmp_path / "recording.webm"
    r = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=320x240:r=15",
            "-t",
            "3.2",
            "-c:v",
            "libvpx",
            "-f",
            "webm",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    )
    webm.write_bytes(r.stdout)
    mp4 = normalize_recording(webm)
    cap = cv2.VideoCapture(str(mp4))
    assert 3 <= cap.get(cv2.CAP_PROP_FRAME_COUNT) / cap.get(cv2.CAP_PROP_FPS) <= 3.4
    cap.release()


@pytest.mark.skipif(
    os.getenv("POSEPLAY_INTEGRATION") != "1", reason="Real model integration opt-in"
)
def test_real_live_reference_websocket_and_reconnect(tmp_path):
    clip = Path(__file__).resolve().parents[2] / "test_data/business-person.mp4"
    with TestClient(create_app(tmp_path)) as c, clip.open("rb") as f:
        r = c.post(
            "/api/live/references",
            data={"mode": "combined"},
            files={"reference": (clip.name, f, "video/mp4")},
        )
        ident = r.json()["id"]
        for _ in range(600):
            j = c.get("/api/jobs/" + ident).json()
            if j["status"] not in ("queued", "processing"):
                break
            time.sleep(0.1)
        assert j["status"] == "ready", j
        cap = cv2.VideoCapture(str(clip))
        ok, image = cap.read()
        cap.release()
        assert ok
        _, jpeg = cv2.imencode(".jpg", image)
        packet = lambda t: struct.pack(">d", t) + jpeg.tobytes()
        with c.websocket_connect("/api/live/" + ident) as ws:
            assert ws.receive_json()["type"] == "ready"
            ws.send_bytes(packet(0.0))
            score = ws.receive_json()
            assert (
                score["type"] == "score"
                and score["scores"]["body"] > 90
                and score["scores"]["expression"] > 90
            )
            with c.websocket_connect("/api/live/" + ident) as other:
                assert other.receive_json()["type"] == "error"
            ws.send_bytes(packet(-1))
            assert ws.receive_json()["type"] == "error"
        with c.websocket_connect("/api/live/" + ident) as again:
            assert again.receive_json()["type"] == "ready"


def test_cancel_preparing_reference_removes_files_and_releases_slot(
    tmp_path, monkeypatch
):
    import threading
    import app.live as live

    entered = threading.Event()
    release = threading.Event()

    def blocked(path, mode, progress, **kwargs):
        entered.set()
        release.wait(5)
        progress(0.5)
        raise live.VideoError("cancel should have been checked")

    monkeypatch.setattr(live, "extract_video", blocked)
    with TestClient(create_app(tmp_path)) as c:
        r = c.post("/api/live/references", files={"reference": ("r.mp4", b"x")})
        ident = r.json()["id"]
        assert entered.wait(2)
        try:
            assert c.delete("/api/live/references/" + ident).status_code == 202
        finally:
            release.set()
        for _ in range(200):
            if not (tmp_path / ident).exists():
                break
            time.sleep(0.01)
        assert not (tmp_path / ident).exists()
        assert (
            c.post(
                "/api/live/references", files={"reference": ("r.mp4", b"x")}
            ).status_code
            == 200
        )
