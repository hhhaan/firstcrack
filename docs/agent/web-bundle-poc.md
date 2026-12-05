# Web bundle override: proof of concept

Question under test: can the desktop app serve its frontend from a directory on disk, in place of the frontend compiled into the binary, without changing how the app behaves? A yes makes it possible to ship frontend-only changes as a signed download, leaving the 20-minute native release for Rust and sidecar changes.

## What exists

- `src-tauri/src/web_bundle.rs` wraps Tauri's asset provider (`Context::set_assets`). At startup it reads `<app local data>/web-bundles/active` into memory. A complete bundle replaces the compiled-in frontend for that run; anything else leaves the compiled-in frontend in place.
- `pnpm poc:web-bundle` (`scripts/poc-web-bundle.mjs`) copies `dist/` there and adds a red badge, so the active frontend is visible at a glance.

Files are still served by Tauri's own protocol, so the page origin does not change.

## Limits of the proof

- **Debug builds only.** `lib.rs` installs the override under `cfg(all(desktop, debug_assertions))`. Release builds do not contain the code path. `pnpm tauri dev` is unaffected too: it loads from the Vite server.
- No download, signature check, version gate, or rollback. The bundle is placed by hand.
- A bundle is accepted when every window start document (`index.html`, `roast-monitor.html`) is present. It is served alone: a file missing from it is a 404, never the compiled-in file of the same name.
- A bundle gets no inline-script CSP hashes. The current `dist` has no inline scripts; a production pipeline must reject a build that does.

## Verified on Linux (WebKitGTK, virtual display)

| Case | Result |
|---|---|
| No bundle directory | Compiled-in frontend |
| Marked bundle installed | Bundle rendered; badge showed `tauri://localhost` and `native ok` |
| Bundle without `roast-monitor.html` | Rejected; compiled-in frontend |

Linux is not a release target. On Linux a bundle's HTML is also served without the CSP meta tag that the build step injects into compiled-in HTML, so the CSP row below is unproven there.

## To verify on macOS and Windows

Build once, then repeat the steps on each OS. The debug build shares the installed app's data directory, so it starts signed in if the installed app is.

```bash
pnpm build:debug                           # macOS; on Windows: pnpm build:sidecar, then pnpm tauri build --debug
pnpm poc:web-bundle install    # then quit and reopen the debug app
```

| # | Check | Pass when |
|---|---|---|
| 1 | Badge | Bottom right reads `WEB BUNDLE \| <origin> \| N stored keys \| native ok`. Origin is `tauri://localhost` on macOS, `http://tauri.localhost` on Windows |
| 2 | Stored data | Still signed in; language, settings and saved lists are the same as before `install` |
| 3 | CSP | App renders fully. With the inspector open, no `Content-Security-Policy` errors in the console |
| 4 | Sidecar | Connect the virtual roaster and start a roast; readings arrive |
| 5 | Second window | The roast monitor window opens and carries the badge |
| 6 | Broken bundle | After `pnpm poc:web-bundle break` and a restart, the app opens without the badge |
| 7 | Removal | After `pnpm poc:web-bundle remove` and a restart, the app opens without the badge, data intact |

Run the binary from a terminal to see the decision on stderr: `[web-bundle] serving N files from ...` or `[web-bundle] compiled-in assets: rejected ...`.

## Outcome

- All rows pass on both systems: build the real pipeline on this mechanism (download, signature, native compatibility gate, boot-failure rollback, deploy workflow).
- Row 1, 2 or 3 fails: serve the bundle through a custom protocol. That changes the origin and adds a one-time migration of stored data.
