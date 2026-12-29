# Study Studio for iPhone and iPad

The app runs on iOS and iPadOS 17 or newer. SwiftUI manages the app lifecycle and system dialogs. WebKit opens the bundled study interface at `studio://local/`. All lessons and the assessment work without a network connection.

## Build and test

Use a Mac with Xcode 27, an iOS simulator runtime, Python 3 and [XcodeGen](https://github.com/yonaskolb/XcodeGen). From the repository root, run

```sh
brew install xcodegen
bash ios/simulator.sh
SIMULATOR_KIND=iPad SIMULATOR_APPEARANCE=dark bash ios/simulator.sh
```

The script creates a temporary simulator and removes it when the run finishes. It checks the bundle and each Xcode target, runs native tests, checks manual pairing with no camera, opens a Spanish lesson, enters a draft and verifies the saved text after relaunch. See `ios/build/` for XCTest results, screenshots and the simulator app. A simulator build runs only in Simulator.

The [iOS workflow](../.github/workflows/ios.yml) runs both configurations on fresh Macs using the [standard Xcode 27 image](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md). The iPhone job also compiles a Release build for arm64 devices and checks its bundled files. That build has no signing identity and stays on the runner. For comparison, choose Xcode 26 in a manual simulator run. The workflow keeps simulator screenshots for seven days, including failure screenshots when the simulator is available. Each run starts with empty test storage. The sync tests use an in-memory service. Keep all test fixtures synthetic.

For interactive development, run `cd ios && xcodegen generate && open StudyStudio.xcodeproj`. Choose the **StudyStudio** scheme. The generated project is disposable. Make project changes in `project.yml`. For a physical device, select the signing team in Xcode and use the registered bundle identifier.

For a release archive, follow [Packaging for TestFlight](RELEASE.md). Run `python3 ios/check_bundle.py --app path/to/StudyStudio.app` to compare the compiled app with the shared assets. The same script without arguments checks the source files on any operating system.

## Native features

- The record and its revision live together in Application Support. Writes use atomic replacement with [complete file protection](https://developer.apple.com/documentation/foundation/nsdata/writingoptions/completefileprotection). A stale revision fails so a newer draft survives.
- Files imports and exports are user-initiated. The app reads a selected UTF-8 file up to 12 MiB and passes the contents to the study engine for validation. Keep exported files private.
- [Speech synthesis](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer) requests Mexican Spanish. A completed playback returns `spoken: true`. An interrupted or unavailable voice must leave the listening attempt unscored.
- The optional Spanish tutor checks the [on-device model](https://developer.apple.com/documentation/foundationmodels/generating-content-and-performing-tasks-with-foundation-models) on iOS 26 or later. It requires a compatible device with the model available. Only the current Spanish learning step, up to four recent messages and the new question go into a fresh model session. Checks and fire topics are excluded. The app stops the request when it leaves the foreground. Generated replies can contain mistakes and never set grades.
- One optional daily reminder follows the device's local clock. Notification access is requested only when enabling reminders.
- [VisionKit](https://developer.apple.com/documentation/visionkit/scanning-data-with-the-camera) asks for camera access when the user selects the pairing scanner. Only a valid 26-character code is returned to the app. No images, links or other QR contents leave the scanner. Manual entry works on devices without camera access.
- Optional sync uses [CryptoKit](https://developer.apple.com/documentation/cryptokit) and an ephemeral native network session. The bundled page cannot send external requests directly. The native API limits requests to the designated sync service and rejects redirects. Tests check interoperability with the desktop and browser format.
- The [Keychain item](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly) for the pairing code stays on the current device and requires it to be unlocked. Tapping a source opens its HTTPS link in a separate browser.

## WebKit contract

Call `await window.webkit.messageHandlers.studio.postMessage({action, ...parameters})` from the main bundled document. Errors return `{error, message}`. The app also sends `studio-pause`, `studio-resume` and `studio-speech-start` events on `window`.

| Action | Parameters | Result |
| --- | --- | --- |
| `read` | — | `{version, value}` with null on first use |
| `write` | `version` and UTF-8 `value` | `{version}` or `revision_conflict` |
| `export` | `value` and optional `filename` | `{saved}` |
| `import` | — | `{value}` with null on cancellation |
| `getPairing` | — | `{value}` with null when unpaired |
| `scanPairing` | User-initiated only | `{value}` with null on cancellation, or `camera_denied` / `scanner_unavailable` |
| `setPairing` | `value` of 20–128 ASCII letters or digits, or null to forget | `{ok}` |
| `vaultKeys` | `code` from the active workspace | `{hash}` |
| `vaultSeal` | `code`, `revision` and UTF-8 `value` | `{payload}` |
| `vaultUnseal` | `code`, `revision` and `payload` | `{value}` |
| `vaultRequest` | `code`, `operation` of status, read or write. Writes also need `revision` and `payload`. | `{rows}` |
| `speak` | `text` and optional `rate` from 0.8 to 1.2 | `{spoken, cancelled}` |
| `stop` | — | `{stopped}` |
| `tutorAvailable` | — | `{available, reason}` |
| `tutor` | Engine `context` and `text` up to 1,000 characters | `{text}` |
| `cancelTutor` | — | `{ok}` |
| `haptic` | `kind` of selection, warning or success | `{ok}` |
| `theme` | `value` of system, light or dark | `{ok}` |
| `getReminder` | — | `{enabled, hour, minute, permission}` |
| `setReminder` | `enabled` and, to enable, `hour` and `minute` | `{enabled, hour, minute, permission}` |

## Before distributing an update

Review [Apple's privacy guidance](https://developer.apple.com/app-store/app-privacy-details/) against the deployed sync service. The manifest accounts for the persistent sync identifier and technical request metadata for app functionality, with tracking disabled. The encryption declaration assumes that the app uses only [Apple platform encryption](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/).

Test audio routing, interruptions, haptics, Files cancellation, QR scanning, camera denial, notifications and locking during a save on a physical device. Export a small backup, check that it opens on desktop, and test restoration on a separate profile. Keep personal data out of screenshots, build logs, source files and issue reports.
