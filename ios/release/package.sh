#!/usr/bin/env bash
# Run only in the protected TestFlight job on a fresh, hosted Mac.
set +x
set -euo pipefail
umask 077

[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${GITHUB_REF:-}" == refs/heads/main &&
   "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && "${RUNNER_OS:-}" == macOS &&
   "${BUILD_NUMBER:-}" =~ ^[1-9][0-9]{0,8}$ && "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || exit 1
cd "$(dirname "$0")/.."
work="$(mktemp -d "$RUNNER_TEMP/studio-sign.XXXXXXXX")"
keychain="$work/distribution.keychain-db"
profile=""
restore=0
output="$RUNNER_TEMP/StudyStudio.ipa.sealed"
stage="validate the environment secrets"

# Signing tools reveal names, certificate details and profile identifiers. Only
# the fixed stage messages go to Actions. Never upload diagnostic files.
exec 3>&1
exec >"$work/build.log" 2>&1
progress() {
  stage="$1"
  printf 'Step • %s\n' "$stage" >&3
}
finish() {
  local result=$?
  set +e
  trap - EXIT INT TERM HUP
  if [[ -n "$profile" ]]; then
    rm -f "$profile" || result=1
  fi
  if [[ -f "$keychain" ]]; then
    security delete-keychain "$keychain" || result=1
  fi
  if [[ "$restore" == 1 ]]; then
    security list-keychains -d user -s "${previous[@]}" || result=1
  fi
  rm -rf "$work" || result=1
  if [[ "$result" -ne 0 ]]; then
    rm -f "$output"
    printf '::error::Could not %s. Private signing diagnostics were discarded.\n' "$stage" >&3
  fi
  exit "$result"
}
trap finish EXIT
trap 'exit 1' INT TERM HUP

[[ -n "$IOS_DISTRIBUTION_P12_PASSWORD" && -n "$IOS_DISTRIBUTION_P12_BASE64" &&
   -n "$IOS_PROFILE_BASE64" && -n "$IPA_RECIPIENT_SPKI_BASE64" &&
   "$IOS_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]
team="$IOS_TEAM_ID"
password="$IOS_DISTRIBUTION_P12_PASSWORD"
recipient="$IPA_RECIPIENT_SPKI_BASE64"
p12="$IOS_DISTRIBUTION_P12_BASE64"
mobileprovision="$IOS_PROFILE_BASE64"
unset IOS_DISTRIBUTION_P12_BASE64 IOS_DISTRIBUTION_P12_PASSWORD IOS_PROFILE_BASE64
unset IOS_TEAM_ID IPA_RECIPIENT_SPKI_BASE64
export TMPDIR="$work/tmp/"
mkdir -p "$TMPDIR"
printf '%s' "$p12" | base64 -D > "$work/distribution.p12"
printf '%s' "$mobileprovision" | base64 -D > "$work/distribution.mobileprovision"
unset p12 mobileprovision

progress "create a temporary signing keychain"
security list-keychains -d user > "$work/original-keychains"
previous=()
while IFS= read -r line; do
  [[ -n "$line" ]] && previous+=("$line")
done < <(sed -E 's/^[[:space:]]*"//;s/"[[:space:]]*$//' "$work/original-keychains")
if [[ -n "${previous[0]:-}" ]]; then restore=1; fi
chain_password="$(openssl rand -hex 32)"
security create-keychain -p "$chain_password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$chain_password" "$keychain"
if [[ "$restore" == 1 ]]; then
  security list-keychains -d user -s "$keychain" "${previous[@]}"
else
  security list-keychains -d user -s "$keychain"
fi

progress "import the distribution identity"
security import "$work/distribution.p12" -k "$keychain" -P "$password" -f pkcs12 \
  -T /usr/bin/codesign -T /usr/bin/security
unset password
rm -f "$work/distribution.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -k "$chain_password" "$keychain"
unset chain_password
security find-identity -v -p codesigning "$keychain" > "$work/identities.txt"

progress "match the certificate, team and App Store provisioning profile"
security cms -D -i "$work/distribution.mobileprovision" > "$work/profile.plist"
python3 release/signing.py prepare "$work" "$team"
uuid="$(cat "$work/uuid")"
identity="$(cat "$work/identity")"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles"
[[ ! -e "$profiles/$uuid.mobileprovision" ]]
profile="$profiles/$uuid.mobileprovision"
cp "$work/distribution.mobileprovision" "$profile"

progress "archive the Release build"
archive="$work/StudyStudio.xcarchive"
xcodebuild archive -project StudyStudio.xcodeproj -scheme StudyStudio \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath "$work/DerivedData" -archivePath "$archive" \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" DEVELOPMENT_TEAM="$team" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$identity" \
  PROVISIONING_PROFILE_SPECIFIER="$uuid"
progress "export the App Store IPA"
xcodebuild -exportArchive -archivePath "$archive" \
  -exportOptionsPlist "$work/ExportOptions.plist" -exportPath "$work/export"

progress "verify the signature, profile, build number and bundled assets"
python3 release/signing.py verify "$work" "$BUILD_NUMBER"
progress "encrypt the signed IPA"
IPA_RECIPIENT_SPKI_BASE64="$recipient" node release/seal-ipa.mjs "$work/StudyStudio.ipa" "$output"
progress "remove the temporary credentials and plaintext files"
