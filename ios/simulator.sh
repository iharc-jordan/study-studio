#!/usr/bin/env bash
# A disposable simulator keeps developer devices and records untouched.
set -euo pipefail
cd "$(dirname "$0")"
plutil -lint StudyStudio/Info.plist StudyStudio/PrivacyInfo.xcprivacy
xcodegen generate
python3 check_bundle.py --project StudyStudio.xcodeproj
mkdir -p build

kind="${SIMULATOR_KIND:-iPhone}"
device="$(python3 - "$kind" <<'PY'
import json
import re
import subprocess
import sys
import uuid

kind = sys.argv[1]
if kind not in ("iPhone", "iPad"):
    sys.exit("Choose iPhone or iPad as SIMULATOR_KIND.")
def simctl(*args):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True)

installed = json.loads(simctl("list", "devices", "available", "--json"))["devices"]
choices = []
for runtime, entries in installed.items():
    # Device-specific runtimes can append a model suffix such as iPhone19-4.
    # Compare the OS versions first, without treating the model as a patch.
    match = re.search(r"\.iOS-(\d+)(?:-(\d+))?(?:-(\d+))?", runtime)
    if not match:
        continue
    version = tuple(int(x or 0) for x in match.groups())
    for device in entries:
        identifier = device.get("deviceTypeIdentifier", "")
        if (".SimDeviceType." + kind + "-") not in identifier or version < (17,):
            continue
        preferred = identifier.endswith((".iPhone-18-Pro", ".iPhone-17-Pro", ".iPhone-16-Pro")) or "11-inch" in identifier
        choices.append((version, preferred, identifier, runtime))
if not choices:
    sys.exit("No compatible simulator found. Install an iOS 17 or newer simulator in Xcode.")
_, _, identifier, runtime = max(choices)
print(f"Testing {identifier.split('.')[-1]} on {runtime.split('.')[-1]}", file=sys.stderr)
print(simctl("create", "Studio-" + uuid.uuid4().hex[:8], identifier, runtime).strip())
PY
)"

results="$PWD/build/TestResults.xcresult"
if [[ -e "$results" ]]; then
  results="$PWD/build/TestResults-$(date +%s)-$$.xcresult"
fi
get_results() {
  local status="$?"
  local folder="$PWD/build/screenshots"
  if [[ -e "$folder" ]]; then
    folder="$PWD/build/screenshots-$(date +%s)-$$"
  fi
  if [[ -d "$results" ]]; then
    xcrun xcresulttool export attachments --path "$results" --output-path "$folder" || true
    # Keep raw test bundles and diagnostics local. Report only counts and test names.
    xcrun xcresulttool get test-results summary --path "$results" | python3 -c '
import json, re, sys
report = json.load(sys.stdin)
for field in ("passedTests", "failedTests", "skippedTests"):
    if isinstance(report.get(field), int):
        print(f"{field} = {report[field]}")
for failure in report.get("testFailures", []):
    name = failure.get("testName", "")
    if re.fullmatch(r"[A-Za-z0-9_ .()/\[\]-]{1,140}", name):
        print(f"Failed test • {name}")
' || true
  fi
  # Capture the screen even if XCTest failed before it could attach an image.
  if [[ "$status" -ne 0 ]] || ! compgen -G "$folder/*.png" >/dev/null; then
    mkdir -p "$folder" && xcrun simctl io "$device" screenshot "$folder/last-screen.png" || true
  fi
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device" || true
}
trap get_results EXIT
# Fail quickly on compiler errors before spending several minutes initializing
# a new simulator. Both phases use the exact same build products and device.
build_args=(-project StudyStudio.xcodeproj -scheme StudyStudio
  -configuration Debug -destination "platform=iOS Simulator,id=$device"
  -derivedDataPath "$PWD/build/DerivedData" -hideShellScriptEnvironment)
xcodebuild build-for-testing "${build_args[@]}"
xcrun simctl bootstatus "$device" -b
case "${SIMULATOR_APPEARANCE:-light}" in
  light|dark) xcrun simctl ui "$device" appearance "${SIMULATOR_APPEARANCE:-light}" ;;
  *) echo "Choose light or dark for SIMULATOR_APPEARANCE." >&2; exit 1 ;;
esac
xcodebuild test-without-building "${build_args[@]}" -resultBundlePath "$results" \
  -parallel-testing-enabled NO -testLanguage en -testRegion US \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 180
python3 check_bundle.py --app build/DerivedData/Build/Products/Debug-iphonesimulator/StudyStudio.app
