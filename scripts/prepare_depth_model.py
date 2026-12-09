"""Download the pinned authors' model, verifying all files before publication."""

import argparse
import hashlib
import json
from pathlib import Path
import tempfile
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="https://huggingface.co",
                        help="Optional HTTPS mirror for the same SHA-256 pinned artifacts.")
    args = parser.parse_args()
    if not args.host.startswith("https://"):
        parser.error("--host must use HTTPS")
    manifest = json.loads((ROOT / "models/depth_manifest.json").read_text(encoding="utf-8"))
    dest = ROOT / "models/depth-anything-v2-small"
    dest.mkdir(exist_ok=True)
    for name, expected in manifest["files"].items():
        target = dest / name
        if target.exists():
            with target.open("rb") as source:
                if hashlib.file_digest(source, "sha256").hexdigest() == expected:
                    continue
            raise SystemExit(f"SHA-256 校验失败。检查并移走 {target} 后重试。")
        url = f"{args.host.rstrip('/')}/{manifest['repository']}/resolve/{manifest['revision']}/{name}"
        temporary = None
        try:
            print("Downloading", name, flush=True)
            checksum = hashlib.sha256()
            with tempfile.NamedTemporaryFile(dir=dest, suffix=".download", delete=False) as out:
                temporary = Path(out.name)
                with urlopen(url, timeout=60) as response:
                    while block := response.read(1024 * 1024):
                        checksum.update(block)
                        out.write(block)
            if checksum.hexdigest() != expected:
                raise SystemExit(f"SHA-256 校验失败：{name}")
            temporary.replace(target)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    print("Depth Anything V2 Small files verified", flush=True)


if __name__ == "__main__":
    main()
