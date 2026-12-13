#!/bin/sh
# Builds the static public site into site/ (demo mode answers /api from public/demo/cache.json).
set -e
cd "$(dirname "$0")/.."
rm -rf site && mkdir -p site/three/build site/three/examples site/pan2-frames
rsync -a --exclude factory public/ site/
cp node_modules/three/build/three.module.js node_modules/three/build/three.core.js site/three/build/ 2>/dev/null || cp node_modules/three/build/three.module.js site/three/build/
rsync -a node_modules/three/examples/jsm site/three/examples/
cp pan2/frames/*_pre_169.jpg site/pan2-frames/
cat > site/vercel.json <<'J'
{ "cleanUrls": true, "rewrites": [{ "source": "/app", "destination": "/app.html" }, { "source": "/er", "destination": "/er.html" }] }
J
du -sh site
