#!/bin/sh
# Exercise the unmodified application in a fresh macOS GUI login session.
set -eu
if [ "$#" -ne 1 ] || [ "$(uname -s)" != Darwin ]; then
  echo "Usage on macOS: verify-macos-first-launch.sh /path/to/A2ACraft.app" >&2
  exit 2
fi
app=$(cd "$1" && pwd -P)
identifier=$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")
if [ "$identifier" != com.thinksyncs.chatui.tauri ]; then
  echo "Expected the normal A2ACraft application bundle" >&2
  exit 1
fi
if [ -e "$HOME/Library/Application Support/$identifier" ]; then
  echo "Use a fresh macOS test account or runner for the first-launch check" >&2
  exit 1
fi
harness=$(CDPATH= cd "$(dirname "$0")/macos-first-launch" && pwd -P)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/a2acraft-first-launch.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
cp -R "$harness" "$scratch/harness"
ln -s "$app" "$scratch/harness/AppUnderTest.app"
if [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ]; then
  # Enable diagnostics on the fresh hosted fixture only.
  mkdir "$scratch/harness/hosted-diagnostics"
fi
status=0
/usr/bin/xcodebuild test -project "$scratch/harness/FirstLaunch.xcodeproj" \
  -scheme FirstLaunch -destination 'platform=macOS,arch=arm64' -derivedDataPath "$scratch/DerivedData" \
  -resultBundlePath "$scratch/FirstLaunch.xcresult" \
  -parallel-testing-enabled NO -test-timeouts-enabled YES -maximum-test-execution-time-allowance 150 || status=$?

# Read the result metadata and export just our window attachment, without exporting automatic captures.
result_object() {
  /usr/bin/xcrun xcresulttool get object --legacy --path "$scratch/FirstLaunch.xcresult" --format json "$@"
}
export_window() {
  plan=$(result_object | jq -er 'first(.actions._values[] | .actionResult.testsRef.id._value // empty)') || return 1
  test=$(result_object --id "$plan" | jq -er 'first(.. | objects | .summaryRef?.id?._value? // empty)') || return 1
  image=$(result_object --id "$test" | jq -er 'first(.. | objects |
    select(.uniformTypeIdentifier?._value? == "public.png" and
      (.name?._value? == "A2ACraftFirstLaunchWindow" or
       ((.filename?._value? // "") | test("^A2ACraftFirstLaunchWindow([_.-].*)?\\.png$")))) |
    .payloadRef.id._value)') || return 1
  /usr/bin/xcrun xcresulttool export object --legacy --path "$scratch/FirstLaunch.xcresult" \
    --id "$image" --type file --output-path "$RUNNER_TEMP/a2acraft-first-launch.png"
}
if [ "$status" -ne 0 ] && [ -d "$scratch/harness/hosted-diagnostics" ]; then
  png="$scratch/harness/hosted-diagnostics/A2ACraftFirstLaunchWindow.png"
  if [ -s "$png" ]; then
    cp "$png" "$RUNNER_TEMP/a2acraft-first-launch.png"
  else
    export_window || echo "FIRST_LAUNCH no app-window attachment could be exported" >&2
  fi
fi
exit "$status"
