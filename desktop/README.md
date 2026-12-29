# Study Studio for Windows

Keep the `desktop` and `web` folders together. Double-click **Study Studio.cmd** to open a Chrome app window. The launcher looks for the Codex desktop Python runtime first. It can also use Python 3.12 or newer on your PATH. No Python packages are needed.

The launcher serves the bundled app at [the local desktop address](http://127.0.0.1:17658/). Opening the shortcut again reuses the running service. An open window checks in locally every five minutes, even when minimized. This does not count as study time. The listener exits after four hours without contact and allows ten minutes to reconnect after a long sleep. Choose **Settings → Quit desktop app** to stop it immediately. A different browser profile or web address has separate local storage.

If the helper stops unexpectedly, the loaded window still has the artwork, lessons, local saving and direct sync. Save your draft and use the shortcut again before reloading or using desktop tutoring. Other devices can sync with this computer turned off.

## Progress and privacy

The browser stores your study record in its local profile. Connect the workspace from within Studio to share progress with a second device. Save a backup before clearing browser data or switching profiles. Keep pairing codes and backups private. Backups can include study answers, notes, drafts and saved tutor messages.

An installation can optionally supply an existing pairing code protected for the current Windows user in `%LOCALAPPDATA%\StudyStudioDistribution\pairing.dpapi`. With no such file, you can still study locally. This launcher is for a trusted personal computer. It listens only on loopback and checks the request origin and a temporary app token. Other software running on this computer may still be able to access the local service. Keep the listener private.

## Optional tutoring

Sign in to ChatGPT in the installed Codex client to use the desktop tutor. Chat and voice share your included allowance. The tutor checks usage before starting a request and pauses if usage is unknown or a reported window reaches 90%. There is no paid API fallback. Concurrent use and delays in usage reporting mean this reserve is an estimate.

During tutoring, OpenAI receives the current lesson context, submitted responses relevant to the activity, a summary of recent practice and up to 12 recent messages from this activity. Live voice also sends microphone audio. The desktop bridge keeps no progress database or microphone recordings. The app can save completed transcripts with progress. Normal account data policies and client logs still apply.

The tutor pauses during recall and the fire baseline. Voice is experimental and can stop after 15 minutes, 90 seconds without a completed exchange, or 15 seconds without a browser poll. If the installed client cannot isolate a tutoring session, use the bundled lessons and reviews.

## Development

Use `"Study Studio.cmd" --check` in Command Prompt from this folder to check the assets without launching an app. Run `"Study Studio.cmd" --serve` for the local service alone. Restart it after changing assets because it serves a snapshot of the files loaded at startup.

From the repository root, run the desktop suite with Python 3.12 or newer.

```sh
python -E -B -X utf8 -m unittest discover -s tests -p "desktop*.py"
```

Tests use temporary local assets and simulated tutor clients. They do not require account credentials or use plan allowance.
