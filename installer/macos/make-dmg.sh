#!/usr/bin/env bash
# Builds a universal (arm64 + x86_64) SoundCloudDownloader.app bundle from published
# macOS single-file folders, embeds the app icon, ad-hoc signs (or Developer ID signs
# via CODESIGN_IDENTITY) inside-out, verifies the signature, and wraps it in a DMG
# with drag-to-Applications layout and first-launch quarantine instructions.
#
# Usage:
#   make-dmg.sh <version> <arm64-publish-dir> <x64-publish-dir> <output.dmg> [icon-file]
#
# Optional environment variables:
#   CODESIGN_IDENTITY      Signing identity (defaults to "-" for ad-hoc signing).
#   CODESIGN_ENTITLEMENTS  Entitlements plist applied to the .NET binaries when using
#                          a non-ad-hoc Developer ID identity (--options runtime).
set -euo pipefail

if [ "$#" -lt 4 ] || [ "$#" -gt 5 ]; then
  echo "Usage: $0 <version> <arm64-publish-dir> <x64-publish-dir> <output.dmg> [icon-file]" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

VERSION="$1"
ARM64_DIR="$2"
X64_DIR="$3"
OUT="$4"
ICON_FILE="${5:-$REPO_ROOT/favicon.ico}"
LAUNCHER_SRC="$SCRIPT_DIR/launcher.c"
INSTRUCTIONS_SRC="$SCRIPT_DIR/HOW TO OPEN.txt"
APP_NAME="SoundCloudDownloader"
BUNDLE_ID="com.keeblernubs.soundclouddownloader"
MIN_MACOS="12.0"

if ! [[ "$VERSION" =~ ^[0-9A-Za-z._-]+$ ]]; then
  echo "Invalid version '$VERSION' (must match ^[0-9A-Za-z._-]+$)." >&2
  exit 1
fi

for tool in cc lipo sips python3 plutil codesign hdiutil xattr; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required macOS tool not found: $tool" >&2
    exit 1
  fi
done

for required in "$LAUNCHER_SRC" "$INSTRUCTIONS_SRC" "$ICON_FILE"; do
  if [ ! -f "$required" ]; then
    echo "Required file not found: $required" >&2
    exit 1
  fi
done

validate_publish_dir() {
  local label="$1"
  local dir="$2"
  local expected_arch="$3"
  local bin="$dir/$APP_NAME"

  if [ ! -f "$bin" ]; then
    echo "Missing $label binary: $bin" >&2
    exit 1
  fi

  local extras
  extras="$(find "$dir" -mindepth 1 -maxdepth 1 ! -name "$APP_NAME" ! -name '.DS_Store')"
  if [ -n "$extras" ]; then
    echo "Unexpected extra files in $label publish dir ($dir):" >&2
    echo "$extras" >&2
    echo "Universal packaging expects single-file builds (PublishSingleFile=true)." >&2
    exit 1
  fi

  local archs
  archs="$(lipo -archs "$bin")"
  if [ "$archs" != "$expected_arch" ]; then
    echo "Architecture mismatch for $label binary ($bin): expected '$expected_arch', got '$archs'." >&2
    exit 1
  fi
}

validate_publish_dir "osx-arm64" "$ARM64_DIR" "arm64"
validate_publish_dir "osx-x64" "$X64_DIR" "x86_64"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

STAGE="$WORK/dmg-root"
APP="$STAGE/${APP_NAME}.app"
ICON_TMP="$WORK/icons"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$ICON_TMP"

# 1. Compile universal (arm64 + x86_64) native launcher stub that execv's the matching slice.
#    Using a tiny universal stub avoids lipo'ing .NET single-file executables directly,
#    preserving each slice's embedded bundle layout and header offsets untouched.
cc -O2 -Wall -Wextra -Werror \
  -mmacosx-version-min="$MIN_MACOS" \
  -arch arm64 -arch x86_64 \
  "$LAUNCHER_SRC" \
  -o "$APP/Contents/MacOS/$APP_NAME"

LAUNCHER_ARCHS="$(lipo -archs "$APP/Contents/MacOS/$APP_NAME")"
case " $LAUNCHER_ARCHS " in
  *" arm64 "*) ;;
  *) echo "Universal launcher missing arm64 slice: $LAUNCHER_ARCHS" >&2; exit 1 ;;
esac
case " $LAUNCHER_ARCHS " in
  *" x86_64 "*) ;;
  *) echo "Universal launcher missing x86_64 slice: $LAUNCHER_ARCHS" >&2; exit 1 ;;
esac

# 2. Copy both single-file binaries and restore executable bits (upload-artifact drops +x).
cp "$ARM64_DIR/$APP_NAME" "$APP/Contents/MacOS/${APP_NAME}-arm64"
cp "$X64_DIR/$APP_NAME" "$APP/Contents/MacOS/${APP_NAME}-x64"
chmod 755 \
  "$APP/Contents/MacOS/$APP_NAME" \
  "$APP/Contents/MacOS/${APP_NAME}-arm64" \
  "$APP/Contents/MacOS/${APP_NAME}-x64"

# 3. Bake app icon into Contents/Resources/AppIcon.icns from favicon.ico.
#    Writes a standard PNG-backed Apple ICNS container directly (avoids iconutil's
#    strict "Invalid Iconset" failures on sips-converted ICO frames).
for size in 16 32 64 128 256 512 1024; do
  sips -s format png -z "$size" "$size" -s dpiWidth 72 -s dpiHeight 72 "$ICON_FILE" \
    --out "$ICON_TMP/${size}.png" >/dev/null
done
python3 - "$ICON_TMP" "$APP/Contents/Resources/AppIcon.icns" <<'PY'
import pathlib, struct, sys

icon_dir = pathlib.Path(sys.argv[1])
out_path = pathlib.Path(sys.argv[2])
entries = [
    (b"icp4", icon_dir / "16.png"),
    (b"icp5", icon_dir / "32.png"),
    (b"icp6", icon_dir / "64.png"),
    (b"ic07", icon_dir / "128.png"),
    (b"ic08", icon_dir / "256.png"),
    (b"ic09", icon_dir / "512.png"),
    (b"ic10", icon_dir / "1024.png"),
    (b"ic11", icon_dir / "32.png"),
    (b"ic12", icon_dir / "64.png"),
    (b"ic13", icon_dir / "256.png"),
    (b"ic14", icon_dir / "512.png"),
]
toc_body = b""
chunks = []
for tag, path in entries:
    payload = path.read_bytes()
    size = 8 + len(payload)
    chunks.append(tag + struct.pack(">I", size) + payload)
    toc_body += tag + struct.pack(">I", size)
toc = b"TOC " + struct.pack(">I", 8 + len(toc_body)) + toc_body
body = toc + b"".join(chunks)
out_path.write_bytes(b"icns" + struct.pack(">I", 8 + len(body)) + body)
PY

# 4. Write and validate Info.plist.
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>${APP_NAME}</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleExecutable</key><string>${APP_NAME}</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>${MIN_MACOS}</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist"

# 5. Strip extended attributes and sign inside-out so Info.plist and AppIcon.icns are sealed.
xattr -cr "$APP"

SIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
RUNTIME_SIGN_ARGS=(--force --sign "$SIGN_IDENTITY")
BUNDLE_SIGN_ARGS=(--force --sign "$SIGN_IDENTITY")
if [ "$SIGN_IDENTITY" != "-" ]; then
  RUNTIME_SIGN_ARGS+=(--options runtime --timestamp)
  BUNDLE_SIGN_ARGS+=(--options runtime --timestamp)
  if [ -n "${CODESIGN_ENTITLEMENTS:-}" ]; then
    RUNTIME_SIGN_ARGS+=(--entitlements "$CODESIGN_ENTITLEMENTS")
  fi
fi

codesign "${RUNTIME_SIGN_ARGS[@]}" \
  --identifier "${BUNDLE_ID}.arm64" \
  "$APP/Contents/MacOS/${APP_NAME}-arm64"
codesign "${RUNTIME_SIGN_ARGS[@]}" \
  --identifier "${BUNDLE_ID}.x64" \
  "$APP/Contents/MacOS/${APP_NAME}-x64"
codesign "${BUNDLE_SIGN_ARGS[@]}" "$APP"

codesign --verify --deep --strict --verbose=4 "$APP"

# 6. Populate DMG root with app, Applications symlink, and first-launch instructions.
cp "$INSTRUCTIONS_SRC" "$STAGE/HOW TO OPEN.txt"
ln -s /Applications "$STAGE/Applications"

mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
hdiutil create \
  -volname "${APP_NAME} ${VERSION}" \
  -srcfolder "$STAGE" \
  -ov \
  -format UDZO \
  "$OUT"

echo "Created universal DMG: $OUT"
