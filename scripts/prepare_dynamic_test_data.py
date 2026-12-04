"""Fetch small real-motion clips and derive explicitly labelled control videos.
Original media licenses and recommended pairings: test_data/dynamic/README.md.
"""

from pathlib import Path
import hashlib
import json
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "test_data/public_sources"
OUTPUT = ROOT / "test_data/dynamic"
EXPECTED = {
    "squats.mp4": "ea9151e447b301985d5d65666551ef863b369a2e0f3a71ddd58abef2e722f96a",
    "01-01-03-02-01-01-01.mp4": "ebc8e90cfcb2e3ace9ea905f3a33eb85bf7276fb21e15e0150b5c54c5e269f04",
    "01-01-03-02-01-02-01.mp4": "d1bd583f6d0240f8cca6bbc9cb650d1ccaad38bc034810063a0cedc1953b8fb4",
    "01-01-08-02-01-01-01.mp4": "20c0a169b8ffb080f000e5731f5a618ba3edc47ae785c97143dbf9c34ba08817",
    "01-01-08-02-01-02-01.mp4": "a2823bd8b580a52442b6eb65becae2dec0180d4554a2c3fcf646ff24888f68bb",
}
FACE = {
    "face_happy_reference.mp4": "01-01-03-02-01-01-01.mp4",
    "face_happy_repeat.mp4": "01-01-03-02-01-02-01.mp4",
    "face_surprise_reference.mp4": "01-01-08-02-01-01-01.mp4",
    "face_surprise_repeat.mp4": "01-01-08-02-01-02-01.mp4",
}
BODY_URL = "https://raw.githubusercontent.com/tensorflow/tfjs-models/6a9a5e8a7f50421ff6310bd1db566b5929ba1ec3/pose-detection/test_data/pose_squats.mp4"


def fetch(name, url):
    path = SOURCES / name
    if not path.exists():
        temporary = path.with_suffix(".download")
        with (
            urllib.request.urlopen(url, timeout=60) as response,
            temporary.open("wb") as target,
        ):
            while chunk := response.read(1024 * 1024):
                target.write(chunk)
        temporary.replace(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != EXPECTED[name]:
        raise RuntimeError("Source checksum changed: " + name)


def ffmpeg(*args):
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True, timeout=120
    )


def main():
    SOURCES.mkdir(parents=True, exist_ok=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    fetch("squats.mp4", BODY_URL)
    for offset in (16, 56):
        if all((SOURCES / name).exists() for name in FACE.values()):
            break
        url = f"https://datasets-server.huggingface.co/rows?dataset=mteb%2FRAVDESS_AV&config=default&split=test&offset={offset}&length=2"
        with urllib.request.urlopen(url, timeout=30) as response:
            rows = json.load(response)["rows"]
        for row in rows:
            record = row["row"]
            if record["video_id"] in EXPECTED:
                fetch(record["video_id"], record["video"]["src"])
    for name in FACE.values():
        fetch(name, "")  # Existing files must still match the recorded source.
    encoding = [
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
    ]
    ffmpeg(
        "-i",
        SOURCES / "squats.mp4",
        "-t",
        "8",
        "-an",
        "-vf",
        "scale=540:960,fps=15",
        *encoding,
        OUTPUT / "body_reference.mp4",
    )
    for name, original in FACE.items():
        ffmpeg(
            "-i",
            SOURCES / original,
            "-an",
            "-vf",
            "scale=960:960:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=15",
            *encoding,
            OUTPUT / name,
        )
    ffmpeg(
        "-i",
        OUTPUT / "body_reference.mp4",
        "-an",
        "-vf",
        "setpts=PTS/1.15,fps=15",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        OUTPUT / "body_attempt_faster.mp4",
    )
    frame = OUTPUT / "frozen-frame.png"
    try:
        ffmpeg("-ss", "2", "-i", OUTPUT / "body_reference.mp4", "-frames:v", "1", frame)
        ffmpeg(
            "-loop",
            "1",
            "-i",
            frame,
            "-t",
            "8",
            "-r",
            "15",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            OUTPUT / "body_attempt_frozen.mp4",
        )
    finally:
        frame.unlink(missing_ok=True)
    print(
        "Prepared seven videos. See test_data/dynamic/README.md for modes and attribution."
    )


if __name__ == "__main__":
    main()
