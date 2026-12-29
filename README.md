# Study Studio

<img src="web/mark.svg" alt="Study Studio" width="72" height="72">

Study everyday Mexican Spanish and revisit fire science through short scenarios, spaced reviews and self-assessment. All lessons ship with the app. Start locally without creating an account.

## Choose a device

| Device | How to start |
| --- | --- |
| iPhone or iPad | Install the private build from TestFlight with your invitation. Requires iOS or iPadOS 17 or newer. [Build from source](ios/README.md) |
| Windows | Double-click [Study Studio.cmd](desktop/Study%20Studio.cmd) in a local checkout. The [Windows app](desktop/README.md) includes optional typed and live voice tutoring through a signed-in Codex client. |
| Web | [Open Study Studio](https://study-studio-tawny.vercel.app/). Let the offline installation finish while online. On a supported device, use the browser’s Install or Add to Home Screen command. |

## A first session

Use **Settings → Name, appearance & audio** to choose a theme, study text size and Spanish voice speed for each device.

1. Choose **Español** for an everyday situation. Predict a response, try speaking it, then use the example to refine your answer. Practice contains ten interactive conversations set in Playa del Carmen.
2. Choose **Bomberos** for the baseline. Work from memory. Use **I don’t recall** when needed or flag an unclear question. Feedback follows each set. Completing the baseline unlocks a personal plan and the fire lessons.
3. Choose **Pause & save** to continue later. **Review** offers a different example when a card is due. Give an honest confidence estimate and compare your wording with the criteria. Waiting longer does not count as a failed attempt.
4. Check **Progress** for active time and skills to revisit. Use **History** to reopen a comparison and **Notebook** to find and edit questions, field reports and takeaways. A search for `cafe` also finds `café`. The schedule uses Playa del Carmen time. Optional iOS reminders use local device time.

Fire material is for classroom study. Scores are self-assessments. They do not establish practical competency, current protocols or authorization. Check the source dates and scope in Library. Use formal training and follow the applicable authority’s guidance in the field.

## Keep your place

Each installation starts with its own record. **Settings → Devices & backups** offers file transfer and private sync. Connecting requires a previously provisioned workspace.

Once paired, each device syncs directly with the service. Your PC can be off. Wait for **Synced** before switching devices. If you studied offline, reopen that device’s app with a connection to send its changes.

- On a connected device, select **Connect another device**. On the new device, choose **Connect your workspace** and scan the QR in the iOS app or enter the code. Review the incoming copy, then choose **Connect & sync**.
- A pairing code grants full access. Keep it private. Use a trusted installation and a private device profile. The web app stores the code and local study record in that browser profile. The iOS app keeps the code in the device Keychain and the record in protected app storage.
- Pause before switching devices and look for **Synced**. If two devices edit offline, compare the two versions and save both files before selecting one. Studio keeps the other copy locally until the next transfer.
- Back up before clearing storage or uninstalling. JSON backups include answers, drafts, notes and saved tutor text. They are readable files and exclude pairing codes. Store them privately. Studio accepts backups up to 32 MiB in UTF-8. A larger record from an older browser installation can still be downloaded as a readable archive.

Connected clients encrypt the record on device. A separate derived proof grants access to a single pre-provisioned database row. The service receives encrypted data, version and request metadata. It cannot recover a lost pairing code for you. The public project key in the app is a service identifier. No privileged credential is needed by clients.

## Development

The shared app uses browser modules and local assets without a runtime package install. Serve only `web/` from a loopback address for local development. Edit artwork in `mark.svg`, `playa.svg` and `fire.svg`. The command below embeds those files in the launch page and regenerates the offline worker. Close older app windows to test an update.

```sh
node scripts/precache.mjs
python -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open [localhost](http://127.0.0.1:8000/). The static deployment publishes only `web/` and checks the release manifest. The Windows service and native app use their own bundled copies. They do not load code from the hosted site.

### Checks

Use Node 24.4 or later and Python 3.12 or later. Playwright is needed only for browser tests.

```sh
node scripts/precache.mjs --check
node --test tests/*.mjs
python -E -B -X utf8 -m unittest discover -s tests -p "desktop*.py"
python ios/check_bundle.py
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1
npx playwright install chromium
node tests/browser.cjs
node tests/clock.cjs
node tests/desktop_idle.cjs
```

The tests use disposable storage and synthetic records. The browser suite covers two isolated profiles, offline startup, a complete lesson, pausing the baseline, input focus, conflicts and backups. It also checks midnight in Playa while the device is in a different time zone, narrow desktop windows with scrollbars and the optional Windows TestFlight expiry display. The [iOS workflow](.github/workflows/ios.yml) runs the Swift and interface tests on iPhone and iPad simulators. [Release packaging](ios/RELEASE.md) is separate from pull requests.

### Project map

| Path | Contents |
| --- | --- |
| [web/core](web/core) | Study engine, scheduling, assessment and record validation |
| [web/data](web/data) | Shared course edition, activities and reference metadata |
| [web](web) | Interface, platform adapters, storage and encrypted sync |
| [desktop](desktop) | Windows launcher and local tutor bridge |
| [ios](ios) | SwiftUI host, WebKit, native storage, speech, reminders, camera and optional on-device Spanish tutor |
| [server](server) | Database schema and row policies for private sync |

A fork works locally without provisioning a database. To run an independent sync service, configure an isolated Supabase project using [the schema](server/workspace.sql), replace its endpoint and publishable key in both clients and update their connection policies. Provision random workspace hashes privately. Never commit personal records, keys, signing files, backup exports or live QR codes.

## Credits

Studio includes [Lucide icons](web/lucide-LICENSE.txt), [QR Code Generator](web/qrcode-LICENSE.txt), [DM Sans](web/fonts/dm-sans-LICENSE.txt) and [Newsreader](web/fonts/newsreader-LICENSE.txt). The bundled notices cover those components. The reference library links to external publishers. Their materials remain subject to their own terms.
