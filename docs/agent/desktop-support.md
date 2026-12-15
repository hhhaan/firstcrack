# Desktop release support

Official builds, native CI tests, release cache warming, updater publication, health checks, and manual rollback support **Apple Silicon macOS and Windows x86_64**. Intel Mac support ended at **v1.3.26**. Local architecture detection and development helpers still work as before; they do not define official support.

## Preserve Intel installations and downloads

- Keep all versioned Intel files under `releases/1.3.26/`, including `First-Crack-1.3.26-x86_64.dmg`, `First-Crack-1.3.26-x86_64.app.tar.gz`, and its `.sig`. The archived installer is [available here](https://dl.firstcrackiscoming.com/releases/1.3.26/First-Crack-1.3.26-x86_64.dmg).
- Leave `releases/latest/First-Crack-x64.dmg` untouched. New publish and manual rollback must neither overwrite nor delete this legacy alias or the versioned Intel files.
- New `latest.json` manifests contain `darwin-aarch64` and `windows-x86_64` only. Do not label a pinned Intel binary with a newer manifest version: the installed app accepts downgrades, and repeatedly downloading an old binary as a newer version can trigger its update loop guard.
- Existing Intel apps remain installed and can run. Their fixed updater endpoint still reads the shared `releases/latest.json`. Tauri updater 2.10.1 resolves the platform URL before returning its version verdict, so a missing `darwin-x86_64` entry produces an update-check error, even for an equal version. It does not install an incompatible ARM binary. The legacy app cannot be changed by this repository update.

## Rollback

Manual rollback requires only the target's ARM updater tarball/signature and Windows MSI/signature, including when the target predates Intel retirement. It publishes the two supported platform entries and updates only their landing aliases. An absent ARM DMG still warns and leaves its alias unchanged.

Automatic recovery after a failed publish retains the exact backed-up `latest.json`, preserving the previous working updater pointer. On the first release after retirement, that backup can contain the v1.3.26 Intel entry; this recovery does not build new Intel binaries or modify Intel download files.

Deployment of these workflow changes takes effect on the next release; editing or committing them does not change the live updater manifest.

## macOS install location and updates

The updater replaces the installed `.app` by renaming it on its own volume. It asks for an administrator password when `/Applications` is not writable, but it cannot install while the app runs from the installer disk image or an App Translocation copy (a read-only copy macOS runs when a quarantined app is opened in place). The install then fails with a read-only file system error.

`src-tauri/src/app_location.rs` detects only those two cases. `/Applications`, `~/Applications` and writable external disks are left alone because updates install there. In those cases the app:

- skips the update download and shows `updater.moveToApplications` instead of the update button
- shows a card that offers to move the app (`features/app-location`), only while no roast is active

Moving copies the bundle with `ditto` to a hidden staging path in `/Applications`, removes the quarantine attribute and verifies the signature with `codesign --verify --deep --strict`. Only then does it swap the copy with any existing app, restoring the old one if the swap fails. It asks for an administrator password when `/Applications` is not writable. After a successful move the app quits and a waiting shell reopens the moved app once this process has exited. If any step fails or the password prompt is cancelled, the app keeps running where it is. The original copy in Downloads or the disk image is not deleted, and the disk image is not ejected.

Check before a release that changes this path, with a signed release build on Apple Silicon:

1. Open the app from the mounted DMG and move it. It reopens from `/Applications`.
2. Open a freshly downloaded, quarantined app from Downloads (translocated) and move it.
3. Move it from a standard (non-administrator) account. The password prompt appears, and cancelling it leaves the app running.
4. Choose Later. The update button stays hidden and nothing is copied.
