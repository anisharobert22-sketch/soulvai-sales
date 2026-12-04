#!/usr/bin/env bash
# Build the web app for the Android shell (served from its own root) and copy it in.
set -euo pipefail
cd /workspace
CODE=$(( ( $(date -u +%s) - $(date -u -d 2026-12-01T00:00:00Z +%s) ) / 60 ))
echo "$CODE" > /workspace/.sales-version-code
echo "SoulvAI Sales 1.0.$CODE"
cd frontend
npm ci --no-audit --no-fund
VITE_BASE=/ VITE_API_BASE="${API_BASE:?API_BASE is empty}" npm run build
npx cap sync android
