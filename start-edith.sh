#!/usr/bin/env bash
set -euo pipefail
exec </dev/null
export PATH="/home/divyanshu/.nvm/versions/node/v26.13.0/bin:/usr/local/bin:/usr/bin:/bin"

echo "Starting E.D.I.T.H. Backend (:8000) & AR HUD Frontend (:3000)..."
cd /mnt/c/Users/divya/.gemini/antigravity/scratch/edith-os
/home/divyanshu/projects/HackTheFlame-Search/Sift/.venv/bin/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 &
BACK_PID=$!

cd /home/divyanshu/projects/edith-fe
npx next start -H 0.0.0.0 -p 3000 &
FRONT_PID=$!

trap "kill $BACK_PID $FRONT_PID 2>/dev/null || true" EXIT INT TERM
wait
