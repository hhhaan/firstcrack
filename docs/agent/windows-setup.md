# Windows setup exe

`First-Crack-Setup.exe` is the first-install window for Windows: a 440×360 window with the logo, one status line and a bar, then the app opens. The code is in [src-tauri/setup](../../src-tauri/setup/Cargo.toml), a crate of its own with only `windows-sys`.

It is a wrapper. The release MSI is embedded in the exe and run with `msiexec /i … /qn /norestart`, so the installed files, the install location and the uninstall entry are the MSI's.

## Rules

- **App updates do not use it.** Never put the exe in `latest.json`: the updater runs any exe as an NSIS installer.
- **It refuses to install while the app is running.** A silent install closes the app and would cut off a roast. It looks for the single-instance mutex, `com.han.firstcrack-sim`. Changing `identifier` in `tauri.conf.json` means changing `APP_MUTEX`.
- **Only `msiexec` is elevated.** The exe itself runs without administrator rights, so the app it opens does too.
- The app's path comes from the `firstcrack://` command the MSI registers in HKLM. If it is missing, the window says the install finished and points to the Start menu.
- The window cannot be closed while Windows Installer runs, because the install would continue unseen.
- Copy is in `state.rs` in the app's four languages, chosen by the Windows display language. Text uses the Windows system font.

## Build and release

- `release.yml` builds it after the MSI, with `SETUP_MSI` pointing at that MSI. The step may fail without stopping the release.
- Publishing adds `releases/{version}/First-Crack-{version}-Setup.exe` and the alias `releases/latest/First-Crack-Setup.exe`. The MSI files and alias stay as they were.
- Rolling back to a version without a setup exe leaves that alias on the newer build, with a warning.
- Without `SETUP_MSI` the exe has no MSI and opens on the failure screen. CI uses that to open the window and keep a screenshot (`windows-setup-screenshot`).

From `src-tauri/setup` on a Mac, `cargo test` runs the state tests and `cargo clippy --target x86_64-pc-windows-gnu` checks the Windows code. Building the exe needs Windows.

## Before linking it from the download page

The exe is not signed, so SmartScreen can warn first. Check on a real PC:

1. A clean install, with the permission prompt accepted and declined.
2. Setup while the app is open, and over an older version.
3. The app opens by itself, without administrator rights, and sign-in returns to it.
4. 100% and 150% display scaling.

After the first release that publishes the alias, add it to `updater-healthcheck.yml`.
