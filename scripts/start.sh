#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -x .venv/bin/python ]; then
  echo '先运行 uv sync --group dev 安装 Python 3.12 环境。' >&2
  exit 1
fi
if [ ! -f frontend/dist/index.html ]; then
  echo '先运行 npm --prefix frontend ci && npm --prefix frontend run build。' >&2
  exit 1
fi
.venv/bin/python scripts/prepare_models.py
export PYTHONPATH="$PWD/backend"
printf '打开 http://127.0.0.1:8000\n'
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${POSEPLAY_PORT:-8000}" --ws-max-size 260000
