from pathlib import Path
import cv2
import numpy as np
import pytest
from app.extraction import extract_video, VideoError


def test_corrupt_input_is_rejected(tmp_path):
    p = tmp_path / "bad.mp4"
    p.write_bytes(b"not a video")
    with pytest.raises(VideoError, match="解码"):
        extract_video(p, "body")


def test_too_short_video_is_rejected(tmp_path):
    p = tmp_path / "short.mp4"
    out = cv2.VideoWriter(str(p), cv2.VideoWriter_fourcc(*"mp4v"), 15, (320, 240))
    for _ in range(10):
        out.write(np.zeros((240, 320, 3), np.uint8))
    out.release()
    with pytest.raises(VideoError, match="3"):
        extract_video(p, "body")


def test_model_directory_is_project_models():
    from app.extraction import MODEL_DIR

    assert MODEL_DIR == Path(__file__).resolve().parents[2] / "models"
