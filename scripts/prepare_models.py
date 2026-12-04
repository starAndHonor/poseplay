"""Download versioned official MediaPipe model bundles; record reproducible hashes."""

from pathlib import Path
import hashlib
import json
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
MODELS = {
    "pose_landmarker_full.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
    "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
}


def main():
    dest = ROOT / "models"
    dest.mkdir(exist_ok=True)
    manifest = []
    for name, url in MODELS.items():
        path = dest / name
        if not path.exists():
            print("Downloading", name, flush=True)
            temporary = path.with_suffix(".download")
            urllib.request.urlretrieve(url, temporary)
            temporary.replace(path)
        manifest.append(
            dict(
                file=name,
                url=url,
                sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                source="Google MediaPipe model bundle, float16 version 1",
                documentation="https://ai.google.dev/edge/mediapipe/solutions/vision",
            )
        )
    old = dest / "models_manifest.json"
    if old.exists():
        previous = {r["file"]: r["sha256"] for r in json.loads(old.read_text())}
        for row in manifest:
            if row["file"] in previous and previous[row["file"]] != row["sha256"]:
                raise RuntimeError("Model checksum mismatch: " + row["file"])
    old.write_text(json.dumps(manifest, indent=2) + "\n")
    print("Models ready", flush=True)


if __name__ == "__main__":
    main()
