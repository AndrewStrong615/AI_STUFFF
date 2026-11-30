#!/bin/bash
# Builds JARVIS.app (and JARVIS-mac.zip; on a Mac also JARVIS.dmg) from the committed code.
#   bash mac/build-app.sh [out-dir]          default out-dir: dist-mac
# The app holds the source; it builds itself on the Mac on first launch (mac/install-mac.sh),
# so the same download works on Apple Silicon and Intel Macs.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$REPO/dist-mac}"
VERSION="${JARVIS_VERSION:-$(cd "$REPO" && git describe --tags --always --dirty 2>/dev/null || echo dev)}"
SHORT="$(node -p "require('$REPO/package.json').version")"

rm -rf "$OUT" && mkdir -p "$OUT"
APPDIR="$OUT/JARVIS.app/Contents"
mkdir -p "$APPDIR/MacOS" "$APPDIR/Resources/payload"
(cd "$REPO" && git archive --format=tar HEAD) | tar -x -C "$APPDIR/Resources/payload"
echo "$VERSION" > "$APPDIR/Resources/payload/VERSION"
cp "$REPO/mac/app/JARVIS" "$APPDIR/MacOS/JARVIS"
cp "$REPO/mac/app/AppIcon.icns" "$APPDIR/Resources/AppIcon.icns"
chmod +x "$APPDIR/MacOS/JARVIS"
cat > "$APPDIR/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>JARVIS</string>
  <key>CFBundleDisplayName</key><string>JARVIS</string>
  <key>CFBundleIdentifier</key><string>local.jarvis.app</string>
  <key>CFBundleExecutable</key><string>JARVIS</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$SHORT</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

if [ "$(uname -s)" = "Darwin" ]; then
  plutil -lint "$APPDIR/Info.plist" >/dev/null
  codesign --force --deep --sign - "$OUT/JARVIS.app" 2>/dev/null || true   # ad-hoc: free, not notarized
  ditto -c -k --keepParent "$OUT/JARVIS.app" "$OUT/JARVIS-mac.zip"
  STAGE="$(mktemp -d)"
  ditto "$OUT/JARVIS.app" "$STAGE/JARVIS.app"
  ln -s /Applications "$STAGE/Applications"
  hdiutil create -quiet -volname JARVIS -srcfolder "$STAGE" -ov -format UDZO "$OUT/JARVIS.dmg"
  rm -rf "$STAGE"
else
  (cd "$OUT" && zip -qry JARVIS-mac.zip JARVIS.app)
fi
echo "Built JARVIS $VERSION in $OUT:"; ls -1 "$OUT"
