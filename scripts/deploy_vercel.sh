#!/bin/sh
# Deploy to Vercel: build public/ from frontend/, then upload.
#   scripts/deploy_vercel.sh          a private preview
#   scripts/deploy_vercel.sh --prod   the live site
# Needs the Vercel CLI (npm i -g vercel), signed in and linked to the project.
set -e
cd "$(dirname "$0")/.."
python3 scripts/vercel_build.py
exec vercel deploy "$@"
