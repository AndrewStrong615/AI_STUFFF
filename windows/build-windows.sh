#!/bin/bash
# Builds JARVIS-windows.zip from the committed code:
#   JARVIS Setup/Set up JARVIS.cmd   double-click this
#   JARVIS Setup/payload/            the code (built on the PC, inside JARVIS's WSL Ubuntu)
#   bash windows/build-windows.sh [out-dir]     default out-dir: dist-win
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$REPO/dist-win}"
VERSION="${JARVIS_VERSION:-$(cd "$REPO" && git describe --tags --always --dirty 2>/dev/null || echo dev)}"
rm -rf "$OUT" && mkdir -p "$OUT/JARVIS Setup/payload"
(cd "$REPO" && git archive --format=tar HEAD) | tar -x -C "$OUT/JARVIS Setup/payload"
echo "$VERSION" > "$OUT/JARVIS Setup/payload/VERSION"
cp "$REPO/windows/Set up JARVIS.cmd" "$OUT/JARVIS Setup/"
cp "$REPO/windows/JARVIS.ico" "$OUT/JARVIS Setup/"
if command -v zip >/dev/null; then
  (cd "$OUT" && zip -qr JARVIS-windows.zip "JARVIS Setup")
else
  (cd "$OUT" && python3 -c "import shutil; shutil.make_archive('JARVIS-windows', 'zip', '.', 'JARVIS Setup')")
fi
echo "Built JARVIS for Windows $VERSION: $OUT/JARVIS-windows.zip"
