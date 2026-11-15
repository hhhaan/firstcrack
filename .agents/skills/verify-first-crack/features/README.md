# First Crack verification map

This directory is the maintained source for verifying the user-facing behavior of First Crack. Read the index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Run `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs launch` so Vite is at `http://127.0.0.1:4173` (or `FC_VERIFY_PORT`). Sidecar calls are answered inside the browser. Port 9999 is not taken.
- The account is the empty stand-in user `e2e@firstcrack.local`. It has no lots, roasts, or profiles until a drive creates them.
- Language is English. Sidebar labels are `Dashboard`, `Bean Inventory`, `Roast History`, `Profiles`, and `Active Roast`.
- Run `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs doctor` and require the ready URL, version, and sidebar.
- Never drive port 1420, the Python sidecar, or a Tauri window. This launch did not start those.

## Driving conventions

- Start every recipe from Dashboard. Views are not URL routes. Reloading `/` returns to Dashboard.
- Prefer `data-testid` and accessible names from the feature file. Bean form labels are not tied to the inputs.
- Treat every command as literal.
- Run a feature with `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive <feature>`.
- A drive replaces `proof/<feature>/` only. Cleanup does not remove proof.
- Do not call `window.__FC_E2E__`.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot and a screenshot. The snapshot names the image `First Crack`.
- Mutation proof includes a second visit through the sidebar and the stand-in row in `side-effect.json`.
- Record the feature id and the sidebar entry with every artifact.
- Report an unreachable path with the command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-fc` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Dashboard](./dashboard.md) covers the landing greeting and the month switcher.
- [Bean inventory](./bean-inventory.md) covers creating a lot and seeing its stock again from the list.
- [Roast history](./roast-history.md) covers the empty history list.
- [Profiles](./profiles.md) covers the empty profile library.
- [Active roast](./active-roast.md) covers opening the roast screen. It does not cover Charge or save.
