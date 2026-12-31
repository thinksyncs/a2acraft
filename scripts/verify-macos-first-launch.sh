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
profile="$HOME/Library/Application Support/$identifier"
if [ -e "$profile" ]; then
  echo "Use a fresh macOS test account or runner for the first-launch check" >&2
  exit 1
fi
harness=$(CDPATH= cd "$(dirname "$0")/macos-first-launch" && pwd -P)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/a2acraft-first-launch.XXXXXX")
# The desktop's saved CLI must have no symlink components (macOS /var is a symlink).
scratch=$(cd "$scratch" && pwd -P)
trap 'rm -rf "$scratch"' EXIT
cp -R "$harness" "$scratch/harness"
ln -s "$app" "$scratch/harness/AppUnderTest.app"
if [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ]; then
  # Enable diagnostics on the fresh hosted fixture only.
  mkdir "$scratch/harness/hosted-diagnostics"
fi
ui_test() {
  /usr/bin/xcodebuild "$1" -project "$scratch/harness/FirstLaunch.xcodeproj" \
    -scheme FirstLaunch -destination 'platform=macOS,arch=arm64' -derivedDataPath "$scratch/DerivedData" \
    -only-testing:"FirstLaunchTests/FirstLaunchTests/$2" -resultBundlePath "$scratch/$3.xcresult" \
    -parallel-testing-enabled NO -test-timeouts-enabled YES -maximum-test-execution-time-allowance 150
}
status=0
ui_test test testNormalLaunchOpensLocalWorkChat FirstLaunch || status=$?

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
  export_window || echo "FIRST_LAUNCH no app-window attachment could be exported" >&2
fi
if [ ! -d "$scratch/harness/hosted-diagnostics" ]; then
  exit "$status"
fi

# Only the fresh hosted account runs the external browser handoff. Preserve the clean
# startup test above and exercise the normal saved CLI preference on this second launch.
umask 077
fixture="$scratch/harness/fixture"
mkdir "$fixture"
cp "$harness/../../test/fake-codex.mjs" "$fixture/fake-codex.mjs"
chmod 700 "$fixture/fake-codex.mjs"
ln -s "$app/Contents/Resources/backend/runtime/chat-ui-node" "$fixture/node"
echo '{"loggedIn":false}' > "$fixture/control.json"
mkdir -p "$profile"
jq -n --arg cli "$fixture/fake-codex.mjs" '{codexPath:$cli,uiLanguage:"en"}' > "$profile/desktop-settings.json"
# Keep cloud-consent cancellation and browser handoff independent, including on failure.
ui_test test-without-building testSettingsOffersCloudConsent Settings || status=$?
ui_test test-without-building testResponsesKeychainLifecycle ResponsesKeychain || status=$?
ui_test test-without-building testConnectOpensDefaultBrowser Login || status=$?
exit "$status"
