#!/usr/bin/env bash
#
# Builds both macOS editions. Run this ON A MAC — electron-builder refuses mac
# targets on any other host, which is why these two artifacts cannot come out of
# the Windows machine the Windows pair was built on.
#
#   cd app && bash tools/build-mac.sh
#
# Produces, in app/dist/, for both Apple Silicon and Intel:
#   Daily Dashboard 4.2.0 arm64.dmg          (with Google sync)
#   Daily Dashboard Offline 4.2.0 arm64.dmg  (no Google sync)
# plus the matching x64 and .zip builds.

set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script must run on macOS. electron-builder cannot cross-build mac targets." >&2
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "==> npm install"
  npm install
fi

# The vendored React and fonts are committed, but regenerate the icons so the
# .icns is present even on a fresh clone.
echo "==> icons"
node tools/make-icon.js

# Unsigned builds: tell electron-builder not to go looking for a keychain
# identity, or it half-signs the bundle and the result will not launch cleanly.
export CSC_IDENTITY_AUTO_DISCOVERY=false

echo "==> edition 1 of 2: with Google sync"
node tools/build-variant.js --sync --no-it --mac

echo "==> edition 2 of 2: without Google sync"
node tools/build-variant.js --no-sync --no-it --mac

echo
echo "==> done. Artifacts:"
ls -lh dist/*.dmg dist/*.zip 2>/dev/null || true

cat <<'NOTE'

These builds are unsigned and un-notarised, so macOS Gatekeeper will refuse the
first launch. The recipient opens it once with: right-click the app in
/Applications -> Open -> Open. After that it launches normally.
To avoid that step you need an Apple Developer ID ($99/yr) and to set
CSC_LINK / CSC_KEY_PASSWORD plus notarisation credentials before building.
NOTE
