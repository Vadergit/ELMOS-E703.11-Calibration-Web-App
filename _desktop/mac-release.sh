#!/usr/bin/env bash
set -euo pipefail

mode=${1:?Expected package or verify}
arch=${2:?Expected x64 or arm64}
case "$arch" in
  x64) macho_arch=x86_64 ;;
  arm64) macho_arch=arm64 ;;
  *) exit 2 ;;
esac

[[ ${APPLE_TEAM_ID:-} =~ ^[A-Z0-9]{10}$ ]] || {
  echo "Missing or invalid APPLE_TEAM_ID." >&2
  exit 1
}
require_developer_id() {
  codesign --verify --strict -R "anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" "$1"
  local signature
  signature=$(codesign -dv --verbose=4 "$1" 2>&1)
  grep -q '^Authority=Developer ID Application:' <<< "$signature"
  grep -Fxq "TeamIdentifier=$APPLE_TEAM_ID" <<< "$signature"
  grep -q '^Timestamp=' <<< "$signature"
}
find_dmg() {
  local files=(dist/ELMOS-Desktop-BETA-*-mac-"$arch".dmg)
  [[ ${#files[@]} == 1 && -f ${files[0]} ]] || {
    echo "Expected one versioned macOS BETA DMG for $arch." >&2
    exit 1
  }
  dmg=${files[0]}
}

case "$mode" in
  package)
    for name in CSC_LINK CSC_KEY_PASSWORD APPLE_API_KEY_PEM APPLE_API_KEY_ID APPLE_API_ISSUER; do
      if [[ -z ${!name:-} ]]; then
        echo "Missing signing configuration: $name" >&2
        exit 1
      fi
    done
    previous_umask=$(umask)
    umask 077
    temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/elmos-signing.XXXXXX")
    trap 'rm -rf "$temp"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    export APPLE_API_KEY="$temp/AuthKey.p8"
    printf '%s\n' "$APPLE_API_KEY_PEM" > "$APPLE_API_KEY"
    unset APPLE_API_KEY_PEM
    umask "$previous_umask"
    export CSC_IDENTITY_AUTO_DISCOVERY=true
    npm run dist -- --mac --"$arch"
    unset CSC_LINK CSC_KEY_PASSWORD
    find_dmg
    require_developer_id "$dmg"
    response="$temp/notarization.json"
    xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" \
      --issuer "$APPLE_API_ISSUER" --wait --timeout 30m --output-format json > "$response"
    node - "$response" <<'JS'
const result = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
console.log(`DMG notarization: ${result.status} (submission ${result.id})`);
if (result.status !== 'Accepted') process.exitCode = 1;
JS
    xcrun stapler staple "$dmg"
    ;;
  verify)
    find_dmg
    hdiutil verify "$dmg"
    require_developer_id "$dmg"
    xcrun stapler validate "$dmg"
    spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
    temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/elmos-verify.XXXXXX")
    mount="$temp/mount"
    cleanup() {
      if mount | grep -Fq " on $mount ("; then hdiutil detach "$mount" || return; fi
      rm -rf "$temp"
    }
    trap cleanup EXIT
    mkdir "$mount"
    hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mount"
    bundle="$mount/ELMOS Calibration Studio.app"
    executable="Contents/MacOS/ELMOS Calibration Studio"
    codesign --verify --deep --strict --verbose=2 "$bundle"
    require_developer_id "$bundle"
    codesign -dv --verbose=4 "$bundle" 2>&1 | grep -E '^CodeDirectory .*flags=.*runtime'
    codesign -d --entitlements - "$bundle" > "$temp/entitlements.plist"
    [[ "$(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.cs.allow-jit' "$temp/entitlements.plist")" == true ]]
    for entitlement in disable-library-validation allow-unsigned-executable-memory; do
      if /usr/libexec/PlistBuddy -c "Print :com.apple.security.cs.$entitlement" "$temp/entitlements.plist" >/dev/null 2>&1; then
        echo "Unexpected entitlement: $entitlement" >&2
        exit 1
      fi
    done
    [[ "$(lipo -archs "$bundle/$executable")" == "$macho_arch" ]]
    xcrun stapler validate "$bundle"
    spctl --assess --type execute --verbose=2 "$bundle"
    DESKTOP_SMOKE_PROFILE="$temp/profile" "$bundle/$executable" --desktop-smoke
    installed="/Applications/ELMOS Calibration Studio.app"
    if [[ -e "$installed" ]]; then
      echo "Installation smoke test requires a clean runner." >&2
      exit 1
    fi
    trap 'rm -rf "$installed"; cleanup' EXIT
    ditto "$bundle" "$installed"
    hdiutil detach "$mount"
    codesign --verify --deep --strict "$installed"
    spctl --assess --type execute --verbose=2 "$installed"
    DESKTOP_SMOKE_PROFILE="$temp/profile" DESKTOP_SMOKE_PERSISTED=1 "$installed/$executable" --desktop-smoke
    ;;
  *) exit 2 ;;
esac
