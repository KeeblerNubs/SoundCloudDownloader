#!/usr/bin/env bash
# Builds SoundCloudDownloader.app from a published macOS folder and wraps it in a DMG
# that contains the usual "drag to Applications" layout.
#
# Usage: make-dmg.sh <version> <publish-dir> <output.dmg>
set -euo pipefail

VERSION="$1"
SRC="$2"
OUT="$3"

WORK="$(mktemp -d)"
APP="$WORK/SoundCloudDownloader.app"

mkdir -p "$APP/Contents/MacOS"
cp -R "$SRC"/. "$APP/Contents/MacOS/"
# upload/download-artifact do not keep the executable bit
chmod +x "$APP/Contents/MacOS/SoundCloudDownloader"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>SoundCloudDownloader</string>
  <key>CFBundleDisplayName</key><string>SoundCloudDownloader</string>
  <key>CFBundleIdentifier</key><string>com.keeblernubs.soundclouddownloader</string>
  <key>CFBundleExecutable</key><string>SoundCloudDownloader</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Ad-hoc sign the whole bundle after it is complete. Without a signature Apple Silicon
# reports the app as "damaged". This is not a developer ID, so Gatekeeper still asks once.
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

ln -s /Applications "$WORK/Applications"
rm -f "$OUT"
hdiutil create -quiet -volname "SoundCloudDownloader $VERSION" -srcfolder "$WORK" -ov -format UDZO "$OUT"
rm -rf "$WORK"
echo "Created $OUT"
