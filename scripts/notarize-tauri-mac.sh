#!/bin/bash
# Submit the signed Tauri app and export a ZIP with the accepted ticket stapled.
set -euo pipefail
umask 077
if [[ $# != 2 || ! -d "$1/Contents" || ! -d "$2" ]]; then
  echo 'Usage: notarize-tauri-mac.sh APP_BUNDLE OUTPUT_DIRECTORY' >&2
  exit 2
fi
: "${MACOS_NOTARY_API_KEY_BASE64:?Missing App Store Connect API key}"
: "${MACOS_NOTARY_KEY_ID:?Missing API key ID}"
: "${MACOS_NOTARY_ISSUER_ID:?Missing team API issuer ID}"
app=$(cd "$1" && pwd -P)
out=$(cd "$2" && pwd -P)
scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/a2acraft-notary.XXXXXX")
trap 'rm -rf "$scratch"' EXIT

printf '%s' "$MACOS_NOTARY_API_KEY_BASE64" | /usr/bin/base64 -D > "$scratch/notary.p8"
unset MACOS_NOTARY_API_KEY_BASE64
/usr/bin/ditto -c -k --keepParent "$app" "$scratch/submission.zip"
submit_status=0
xcrun notarytool submit "$scratch/submission.zip" --key "$scratch/notary.p8" \
  --key-id "$MACOS_NOTARY_KEY_ID" --issuer "$MACOS_NOTARY_ISSUER_ID" \
  --wait --timeout 30m --output-format json > "$scratch/result.json" || submit_status=$?
if [[ ! -s "$scratch/result.json" ]]; then
  echo "Apple returned no submission record (notarytool exit $submit_status)" >&2
  exit 1
fi
node --input-type=module - "$scratch/result.json" <<'JS'
import {readFileSync} from 'node:fs';
const {id, status} = JSON.parse(readFileSync(process.argv[2], 'utf8'));
console.log('Apple notarization', id, status);
if (status !== 'Accepted') process.exit(1);
JS
if [[ $submit_status != 0 ]]; then exit "$submit_status"; fi
xcrun stapler staple "$app"
xcrun stapler validate "$app"
/usr/bin/codesign --verify --deep --strict "$app"
/usr/sbin/spctl --assess --type execute --verbose=4 "$app"
filename=A2ACraft-mac-arm64.zip
/usr/bin/ditto -c -k --keepParent "$app" "$out/$filename"
(cd "$out" && /usr/bin/shasum -a 256 "$filename" > SHA256SUMS)
