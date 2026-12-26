#!/usr/bin/env bash
set -euo pipefail
export PATH="/home/divyanshu/.nvm/versions/node/v26.13.0/bin:/usr/local/bin:/usr/bin:/bin"

echo "=== 1. Running Backend Unit Tests ==="
cd /mnt/c/Users/divya/.gemini/antigravity/scratch/edith-os
/home/divyanshu/projects/HackTheFlame-Search/Sift/.venv/bin/python -m pytest backend/tests/test_api.py -v

echo "=== 2. Syncing Frontend Source to Ext4 Build Workspace ==="
rm -rf /home/divyanshu/projects/edith-fe/src
cp -r /mnt/c/Users/divya/.gemini/antigravity/scratch/edith-os/frontend/src /home/divyanshu/projects/edith-fe/src

echo "=== 3. Typechecking and Building Next.js Production Bundle ==="
cd /home/divyanshu/projects/edith-fe
npx tsc --noEmit
npm run build

echo "=== 4. Stopping Previous Daemon Processes ==="
pkill -f "uvicorn backend.main:app" 2>/dev/null || true
pkill -f "next start" 2>/dev/null || true
sleep 1
echo "=== Rebuild & Test Complete ==="
