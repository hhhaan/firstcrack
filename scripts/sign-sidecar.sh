#!/usr/bin/env bash
# Sign every Mach-O file in src-tauri/binaries/sidecar with the Developer ID (macOS only).
# Tauri signs externalBin and frameworks but not the files it copies through
# bundle.macOS.files, and notarization rejects the app if any of them is unsigned.
# Needs APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD and APPLE_SIGNING_IDENTITY.
set -euo pipefail

cd "$(dirname "$0")/.."
DIR="src-tauri/binaries/sidecar"
: "${APPLE_CERTIFICATE:?}" "${APPLE_CERTIFICATE_PASSWORD:?}" "${APPLE_SIGNING_IDENTITY:?}"
[[ -x "$DIR/sidecar" ]] || { echo "::error::sidecar missing or not executable: $DIR/sidecar"; exit 1; }

# Same temporary keychain setup as tauri-macos-sign, which makes its own later in the build.
TMP="$(mktemp -d)"
KEYCHAIN="$TMP/sidecar.keychain-db"
KEYCHAIN_PASSWORD="$(openssl rand -hex 16)"
SEARCH_LIST=()
while IFS= read -r line; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line#\"}"
    line="${line%\"}"
    [[ -z "$line" ]] || SEARCH_LIST+=("$line")
done < <(security list-keychains -d user)

cleanup() {
    # delete-keychain also takes it off the search list.
    security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true
    rm -rf "$TMP"
}
trap cleanup EXIT

(umask 077 && printf '%s' "$APPLE_CERTIFICATE" | tr -d '[:space:]' | base64 --decode >"$TMP/cert.p12")
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -t 3600 -u "$KEYCHAIN"
security import "$TMP/cert.p12" -f pkcs12 -t agg -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign -k "$KEYCHAIN"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
# ${arr[@]+...}: macOS bash 3.2 treats an empty array as unset under set -u.
security list-keychains -d user -s ${SEARCH_LIST[@]+"${SEARCH_LIST[@]}"} "$KEYCHAIN"

LIBS=()
while IFS= read -r -d '' path; do
    case "$(file -b "$path")" in
        *Mach-O*) [[ "$path" == "$DIR/sidecar" ]] || LIBS+=("$path") ;;
        *) ;;
    esac
done < <(find "$DIR" -type f -print0)
[[ "${#LIBS[@]}" -gt 0 ]] || { echo "::error::no libraries found in $DIR"; exit 1; }

SIGN=(codesign --force --timestamp --options runtime --keychain "$KEYCHAIN" -s "$APPLE_SIGNING_IDENTITY")
# Libraries first, then the executable that loads them.
"${SIGN[@]}" "${LIBS[@]}"
"${SIGN[@]}" --entitlements src-tauri/entitlements.plist "$DIR/sidecar"
codesign --verify --strict "${LIBS[@]}" "$DIR/sidecar"
echo "✅ signed ${#LIBS[@]} libraries and the sidecar executable"
