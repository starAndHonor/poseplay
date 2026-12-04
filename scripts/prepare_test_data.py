"""Create explicitly static smoke-test clips from official MediaPipe test images.
These are pipeline fixtures, NOT imitation-quality evaluation data.
"""

from pathlib import Path
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def main():
    folder = ROOT / "test_data"
    folder.mkdir(exist_ok=True)
    for image, stem in [
        ("pose.jpg", "pose"),
        ("portrait.jpg", "portrait"),
        ("business-person.png", "business-person"),
    ]:
        src = folder / image
        if not src.exists():
            urllib.request.urlretrieve(
                "https://storage.googleapis.com/mediapipe-assets/" + image, src
            )
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                "-loop",
                "1",
                "-i",
                str(src),
                "-t",
                "4",
                "-r",
                "15",
                "-vf",
                "scale=960:960:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(folder / (stem + ".mp4")),
            ],
            check=True,
        )
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-i",
            str(folder / "business-person.mp4"),
            "-vf",
            "scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2",
            "-pix_fmt",
            "yuv420p",
            str(folder / "camera.y4m"),
        ],
        check=True,
    )
    print(
        "Static smoke fixtures ready: pose/body, portrait/face, business-person/combined."
    )


if __name__ == "__main__":
    main()
