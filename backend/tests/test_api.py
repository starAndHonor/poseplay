from fastapi.testclient import TestClient
from app.main import create_app


def test_health_and_invalid_mode(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        assert c.get("/api/health").status_code == 200
        r = c.post(
            "/api/compare",
            data={"mode": "bad"},
            files={"reference": ("r.mp4", b"bad"), "attempt": ("a.mp4", b"bad")},
        )
        assert r.status_code == 422


def test_corrupt_upload_returns_rejected_job(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        r = c.post(
            "/api/compare",
            data={"mode": "body"},
            files={"reference": ("r.mp4", b"bad"), "attempt": ("a.mp4", b"bad")},
        )
        assert r.status_code == 200
        job = c.get("/api/jobs/" + r.json()["id"]).json()
        import time

        for _ in range(100):
            if job["status"] not in ("queued", "processing"):
                break
            time.sleep(0.02)
            job = c.get("/api/jobs/" + job["id"]).json()
        assert job["status"] == "rejected"
        assert "解码" in job["error"]
        assert c.get("/api/results/" + job["id"]).status_code == 409


def test_unknown_media_does_not_expose_local_files(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        assert c.get("/api/media/not-a-job/reference").status_code == 404
        assert c.get("/api/media/../../etc/passwd/reference").status_code == 404


def test_job_survives_restart(tmp_path):
    import json

    j = tmp_path / ("a" * 32)
    j.mkdir()
    (j / "job.json").write_text(
        json.dumps({"id": "a" * 32, "status": "processing", "progress": 0.2})
    )
    with TestClient(create_app(tmp_path)) as c:
        assert c.get("/api/jobs/" + "a" * 32).json()["status"] == "interrupted"


def test_declared_large_request_rejected_before_multipart(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        r = c.post(
            "/api/compare",
            content=b"x",
            headers={
                "Content-Length": str(210 * 1024 * 1024),
                "Content-Type": "multipart/form-data; boundary=x",
            },
        )
        assert r.status_code == 413
        assert list(tmp_path.iterdir()) == []


def test_chunked_large_request_rejected_before_full_body(tmp_path, monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "MAX_REQUEST", 1024)

    def stream():
        yield b'--x\r\nContent-Disposition: form-data; name="reference"; filename="a.mp4"\r\n\r\n'
        yield b"x" * 2048
        yield b"x" * 2048

    with TestClient(create_app(tmp_path)) as c:
        r = c.post(
            "/api/compare",
            content=stream(),
            headers={"Content-Type": "multipart/form-data; boundary=x"},
        )
        assert r.status_code == 413, r.text


def test_bounded_queue_and_persisted_cleanup(tmp_path, monkeypatch):
    import threading
    import app.main as main

    event = threading.Event()

    def blocked(*args, **kwargs):
        event.wait(5)
        raise main.VideoError("解码失败")

    monkeypatch.setattr(main, "extract_video", blocked)
    with TestClient(create_app(tmp_path)) as c:
        try:
            for _ in range(3):
                assert (
                    c.post(
                        "/api/compare",
                        data={"mode": "body"},
                        files={
                            "reference": ("r.mp4", b"x"),
                            "attempt": ("a.mp4", b"x"),
                        },
                    ).status_code
                    == 200
                )
            r = c.post(
                "/api/compare",
                data={"mode": "body"},
                files={"reference": ("r.mp4", b"x"), "attempt": ("a.mp4", b"x")},
            )
            assert r.status_code == 429
            assert len(list(tmp_path.iterdir())) == 3
        finally:
            event.set()
    with TestClient(create_app(tmp_path)) as c:
        jobs = c.get("/api/jobs").json()
        assert len(jobs) == 3
        for j in jobs:
            assert c.delete("/api/jobs/" + j["id"]).status_code == 200
        assert list(tmp_path.iterdir()) == []


def test_low_confidence_landmarks_are_not_drawn_as_observed():
    import numpy as np
    from app.main import _points

    points = np.ones((1, 33, 3))
    confidence = np.ones((1, 33))
    confidence[0, 23] = 0.1
    result = _points(points, confidence)
    assert result[0][23] is None
    assert result[0][11] == [1.0, 1.0, 1.0]


def test_history_tolerates_record_deleted_during_listing(tmp_path, monkeypatch):
    import json
    from pathlib import Path

    ident = "b" * 32
    folder = tmp_path / ident
    folder.mkdir()
    job = folder / "job.json"
    job.write_text(json.dumps({"id": ident, "status": "completed"}))
    app = create_app(tmp_path)
    original = Path.read_text

    def concurrent_delete(path, *args, **kwargs):
        if path == job:
            raise FileNotFoundError(str(job))
        return original(path, *args, **kwargs)

    with TestClient(app) as c:
        monkeypatch.setattr(Path, "read_text", concurrent_delete)
        assert c.get("/api/jobs").json() == []
