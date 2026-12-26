#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SIDECAR_DIR="$REPO_ROOT/src-tauri/sidecar"
BINARIES_DIR="$REPO_ROOT/src-tauri/binaries"

# PyInstaller — venv 우선, 없으면 PATH (CI: pip install pyinstaller 후 사용)
cd "$SIDECAR_DIR"
PYINSTALLER="$SIDECAR_DIR/.venv/bin/pyinstaller"
if [ ! -f "$PYINSTALLER" ]; then
    PYINSTALLER="$SIDECAR_DIR/venv/bin/pyinstaller"
fi
if [ ! -f "$PYINSTALLER" ]; then
    PYINSTALLER=$(command -v pyinstaller 2>/dev/null || true)
fi
if [ -z "$PYINSTALLER" ]; then
    echo "❌ PyInstaller not found. Run: cd src-tauri/sidecar && python -m venv .venv && .venv/bin/pip install pyinstaller -r requirements.txt"
    exit 1
fi

"$PYINSTALLER" sidecar.spec --distpath "$SIDECAR_DIR/dist" --workpath "$SIDECAR_DIR/build" --noconfirm

# The whole onedir folder goes into the app bundle (tauri.macos.conf.json, tauri.windows.conf.json).
# -R keeps the symlinks inside Python.framework on macOS.
mkdir -p "$BINARIES_DIR"
rm -rf "$BINARIES_DIR/sidecar"
cp -R "$SIDECAR_DIR/dist/sidecar" "$BINARIES_DIR/sidecar"
echo "✅ sidecar → $BINARIES_DIR/sidecar"
