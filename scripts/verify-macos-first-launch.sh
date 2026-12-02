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
  # The XCTest runner receives a path in its temporary harness, never a desktop capture path.
  mkdir "$scratch/harness/hosted-diagnostics"
fi
status=0
/usr/bin/xcodebuild test -project "$scratch/harness/FirstLaunch.xcodeproj" \
  -scheme FirstLaunch -destination 'platform=macOS,arch=arm64' -derivedDataPath "$scratch/DerivedData" \
  -parallel-testing-enabled NO -test-timeouts-enabled YES -maximum-test-execution-time-allowance 150 || status=$?
if [ "$status" -ne 0 ] && [ -f "$scratch/harness/hosted-diagnostics/window.png" ]; then
  cp "$scratch/harness/hosted-diagnostics/window.png" "$RUNNER_TEMP/a2acraft-first-launch.png"
fi
exit "$status"
