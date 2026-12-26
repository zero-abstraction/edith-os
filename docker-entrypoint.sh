#!/usr/bin/env bash
set -euo pipefail

echo "[E.D.I.T.H.] Starting FastAPI intelligence core on 127.0.0.1:8000..."
/opt/venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 &
BACK_PID=$!

cleanup() {
  kill "$BACK_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 30); do
  if /opt/venv/bin/python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)" 2>/dev/null; then
    echo "[E.D.I.T.H.] Backend core healthy."
    break
  fi
  sleep 0.5
done

echo "[E.D.I.T.H.] Starting Next.js HUD & reverse proxy on 0.0.0.0:${PORT:-3000}..."
cd /app/frontend
exec ./node_modules/.bin/next start -H 0.0.0.0 -p "${PORT:-3000}"
