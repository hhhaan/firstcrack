---
name: verify-first-crack
description: "Drive the First Crack roastery webview the way a user does — sidebar views for dashboard, bean inventory, roast history, profiles, and active roast. Use for a behavior proof, /verify-first-crack, or before calling a UI change done. Refuses the user's Tauri session and any sidecar it did not start."
---

# Verify First Crack

First Crack is a Tauri desktop app. The user touches the React webview. Views are in-memory (`App.tsx` `view` state), not URL routes. A reload returns to Dashboard. The Python sidecar listens only on `127.0.0.1:9999` (`SIDECAR_BASE` in `src/shared/lib/sidecar.ts`). Vite for `pnpm dev` and `pnpm tauri dev` binds port **1420** with `strictPort`.

Two desktop instances cannot be isolated: they share port 1420, port 9999, the Tauri store, and the hosted Supabase project `vjdgdolfxvnxushxrmff`. Do not drive a session this skill did not start. Do not kill a process by name.

The harness is `verify-fc`. From the repo root:

```bash
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs launch
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs doctor
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive beans
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs cleanup
```

`drive` accepts `dashboard`, `beans`, `history`, `profiles`, or `roast`. Read `features/README.md` before choosing a feature, then follow that feature file. One green drive does not cover the other files.

## Launch

`launch` starts one process and refuses to attach to anything already running:

`pnpm exec vite --host 127.0.0.1 --port 4173 --strictPort` with `VITE_SUPABASE_URL=https://e2e.supabase.local`, `VITE_SUPABASE_ANON_KEY=e2e-anon-key`, and `VITE_E2E=1`. Override the Vite port with `FC_VERIFY_PORT`. `1420` and `9999` are rejected. If 4173 is taken, launch exits 3 and does not kill the occupant.

It does not bind port 9999 and it does not start `src-tauri/sidecar/main.py`. A user `pnpm dev` can keep its sidecar. Sidecar HTTP from the verification browser is answered by `drive/sidecar-route.ts` (`page.route` on `http://127.0.0.1:9999/**` and `http://localhost:9999/**`) before `page.goto`. Those requests never leave Playwright. The fulfilled `/status` uses `machine_id: "__virtual__"` and `display_name: "Verification mock"`.

Ready means `GET http://127.0.0.1:4173/` is 200 and the body contains `First Crack — Roastery Dashboard` and `id="root"`. A listening socket is not enough.

`launch` prints `ready http://127.0.0.1:4173` and writes `/tmp/fc-verify/run.json` (pid, listen pids, version from `package.json`). Log: `/tmp/fc-verify/vite.log`. A second `launch` while that pid is alive exits 2.

### Stand-in (not the desktop app)

This checkout is proved in Chromium against that Vite process. A run on the real target still has to cover every step below. Until then they are unverified:

- The window is Playwright's Chromium, not the Tauri webview. `e2e/fixtures/tauri-stub.ts` stubs `window.__TAURI_INTERNALS__.invoke` and loads `src-tauri/src/browser_defaults.js`. Native dialogs, the Tauri store file, and the packaged sidecar binary are not used.
- Auth is a localStorage seed (`sb-e2e-auth-token`, user `e2e@firstcrack.local`, language `en`) from `e2e/fixtures/auth.ts`. There is no password login and no hosted session.
- Supabase Auth and PostgREST are intercepted in the browser by `e2e/fixtures/mock-supabase.ts` into an in-memory `MockDb`. No migration, RLS, or row in project `vjdgdolfxvnxushxrmff` is involved. `VITE_E2E=1` also installs `window.__FC_E2E__`. Drive recipes must not call it.
- Sidecar calls are fulfilled inside Playwright by `drive/sidecar-route.ts`. They are not `src-tauri/sidecar/main.py` and not a roaster. A fulfilled `/status` does not mean a machine is connected. The user's process on port 9999 is not contacted.

## Doctor

Run `doctor` before every drive, and whenever the page looks wrong. It is read-only. It fails closed unless all of these hold:

- `/tmp/fc-verify/run.json` exists and the recorded Vite pid is alive.
- The listen pids on the recorded Vite port are exactly the set saved at launch, and that port is not 1420 or 9999.
- The Vite listener's cwd is this repo.
- `package.json` `version` still equals the version recorded at launch.
- The shell HTML check from Launch still passes. Doctor does not request port 9999.
- Playwright can open `/`, seed the stand-in session, intercept sidecar calls, and see `app-sidebar`, the image named `First Crack`, `nav-dashboard` with `aria-current="page"`, and a greeting `Good morning`, `Good afternoon`, or `Good evening`.

A hosted login is not checked, because this instance has none.

## Drive

Playwright drives the Vite URL from `run.json` through `e2e/fixtures/app.ts` (`authedPage`). Language is English. Viewport is Desktop Chrome.

Stable handles:

- Sidebar: `data-testid="app-sidebar"`. Each view button is `data-testid="nav-<view>"` and `aria-label` is the English name (`Dashboard`, `Bean Inventory`, `Roast History`, `Profiles`, `Active Roast`). `aria-current="page"` marks the open view.
- Content: `data-testid="app-content"` when you need the panel. Prefer the heading or the test id named in the feature file.
- The bean form (on the page while the inventory is empty, otherwise in a dialog): use `bean-form-name`, `bean-form-stock`, and `bean-form-submit`. Do not tab through the form.

Do not call `window.__FC_E2E__`, `forceChargedSession`, or any other test setter. Do not `page.route` a shortcut that skips the click the feature file names. The feature file's command is the whole drive:

```bash
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive <feature>
```

That replaces `.cursor/skills/verify-first-crack/proof/<feature>/` and then runs only that feature's spec. Other features' proof directories stay.

There is no deep link. Every drive starts from Dashboard after a fresh page load.

## Evidence

Proof for a drive is the directory `drive` prints, under `.cursor/skills/verify-first-crack/proof/<feature>/`. Cleanup does not remove it. A later drive of the same feature replaces that directory only.

Each UI step that the spec captures writes:

- `<step>.png` — the screen after the action, with the First Crack mark in the sidebar.
- `<step>.aria.txt` — the page ARIA snapshot. It includes the image name `First Crack`.
- `side-effect.json` or `result.json` — feature id, entry point, `document.title` (`First Crack — Roastery Dashboard`), and any stand-in row the click wrote.

Standards:

- Use the click path in the feature file. A passing unit test or a call to `__FC_E2E__` is not a proof.
- Capture the action and the state after it. For a save, leave the screen and come back through the sidebar.
- A bean lot's stored stock is the `MockDb` grams in `side-effect.json` plus `data-stock-kg` and `bean-current-stock` on screen. That stand-in is not a hosted `roast_sessions` or inventory row.
- `drive/sidecar-route.ts` fulfills `/connect` and `/temperatures` in the browser and never calls `route.continue()`. Do not treat those responses as a machine move. Opening Active Roast does not prove Charge or a saved roast.
- `VITE_E2E=1` is not a dry-run of the desktop app. It still serves the real `src/main.tsx` and it still installs the test bridge. Doctor confirms the bridge's host page. Drives must not call the bridge.

## Cleanup

```bash
node .cursor/skills/verify-first-crack/bin/verify-fc.mjs cleanup
```

This sends `SIGTERM`, then `SIGKILL`, to the process group of the Vite pid stored in `/tmp/fc-verify/run.json`. It deletes `run.json` and `/tmp/fc-verify/playwright-output`. It does not delete `.cursor/skills/verify-first-crack/proof/`, and it does not signal anything on port 9999. If the Vite port is still listening under some other pid, cleanup prints that pid and leaves it alone.

Run cleanup after a failed launch or drive too, so the next attempt is not looking at a half-started port.

## Helpers

| Command | What it does |
| --- | --- |
| `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs launch` | Start the isolated Vite server, or exit 2 if this run is already up, or exit 3 if port 4173 is taken. Does not bind 9999. |
| `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs doctor` | Read-only check that this Vite instance is the one launch started and the signed-in shell is visible. |
| `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive <feature>` | Run one feature spec. Sidecar calls are fulfilled in the browser. Writes `proof/<feature>/`. |
| `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs cleanup` | Stop the Vite pid from `run.json`. Proof stays. Port 9999 is left alone. |
