# Desktop release support

Official builds, native CI tests, release cache warming, updater publication, health checks, and manual rollback support **Apple Silicon macOS and Windows x86_64**. Intel Mac support ended at **v1.3.26**. Local architecture detection and development helpers still work as before; they do not define official support.

Intel workflow matrix entries remain commented out for reference. Uncommenting them alone does not restore updater publication, health checks, release gating, or rollback support.

## Preserve Intel installations and downloads

- Keep all versioned Intel files under `releases/1.3.26/`, including `First-Crack-1.3.26-x86_64.dmg`, `First-Crack-1.3.26-x86_64.app.tar.gz`, and its `.sig`. The archived installer is [available here](https://dl.firstcrackiscoming.com/releases/1.3.26/First-Crack-1.3.26-x86_64.dmg).
- Leave `releases/latest/First-Crack-x64.dmg` untouched. New publish and manual rollback must neither overwrite nor delete this legacy alias or the versioned Intel files.
- New `latest.json` manifests contain `darwin-aarch64` and `windows-x86_64` only. Do not label a pinned Intel binary with a newer manifest version: the installed app accepts downgrades, and repeatedly downloading an old binary as a newer version can trigger its update loop guard.
- Existing Intel apps remain installed and can run. Their fixed updater endpoint still reads the shared `releases/latest.json`. Tauri updater 2.10.1 resolves the platform URL before returning its version verdict, so a missing `darwin-x86_64` entry produces an update-check error, even for an equal version. It does not install an incompatible ARM binary. The legacy app cannot be changed by this repository update.

## Rollback

Manual rollback requires only the target's ARM updater tarball/signature and Windows MSI/signature, including when the target predates Intel retirement. It publishes the two supported platform entries and updates only their landing aliases. An absent ARM DMG still warns and leaves its alias unchanged.

Automatic recovery after a failed publish retains the exact backed-up `latest.json`, preserving the previous working updater pointer. On the first release after retirement, that backup can contain the v1.3.26 Intel entry; this recovery does not build new Intel binaries or modify Intel download files.

Deployment of these workflow changes takes effect on the next release; editing or committing them does not change the live updater manifest.
