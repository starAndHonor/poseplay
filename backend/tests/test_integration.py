"""Opt-in real inference, no mocked model outputs. Requires prepared models/fixtures."""

import os
import time
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.main import create_app


@pytest.mark.skipif(
    os.getenv("POSEPLAY_INTEGRATION") != "1",
    reason="Set POSEPLAY_INTEGRATION=1 after preparing model/test assets",
)
@pytest.mark.parametrize(
    "name,mode",
    [("pose", "body"), ("portrait", "face"), ("business-person", "combined")],
)
def test_real_upload_analysis_result_and_range(tmp_path, name, mode):
    clip = Path(__file__).resolve().parents[2] / "test_data" / (name + ".mp4")
    with (
        TestClient(create_app(tmp_path)) as c,
        clip.open("rb") as r,
        clip.open("rb") as a,
    ):
        response = c.post(
            "/api/compare",
            data={"mode": mode},
            files={
                "reference": (clip.name, r, "video/mp4"),
                "attempt": (clip.name, a, "video/mp4"),
            },
        )
        assert response.status_code == 200, response.text
        ident = response.json()["id"]
        for _ in range(300):
            job = c.get("/api/jobs/" + ident).json()
            if job["status"] not in ("queued", "processing"):
                break
            time.sleep(0.1)
        assert job["status"] == "completed", job
        result = c.get("/api/results/" + ident).json()
        assert result["scores"]["total"] > 95
        assert len(result["timeline"]) >= 30
        visual = result["visualization"]["reference"]
        assert len(visual["frames"]) == len(visual["times"])
        if mode != "body":
            assert any(len(f["face_points"]) == 478 for f in visual["frames"])
        if mode != "face":
            assert any(f["world"][11] is not None for f in visual["frames"])
        assert result["metadata"]["reference"]["model_hashes"]
        media = c.get(result["videos"]["reference"], headers={"Range": "bytes=0-99"})
        assert media.status_code == 206 and len(media.content) == 100
        assert c.delete("/api/jobs/" + ident).status_code == 200
        assert c.get("/api/jobs/" + ident).status_code == 404
