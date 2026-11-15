# Active roast

Active roast is the live roasting screen. Opening it shows the temperature chart's side panel and a control for the current phase. A saved roast is a later step this drive does not take.

## Sub-features

- `roast-open` opens Active Roast from the sidebar and shows the side panel.
- `roast-control` shows either `Roast Ready` or `Charge`, depending on phase.
- `roast-save` is the Charge, end, and save path. This map does not drive it.

## How to get to it (user POV)

- Choose `Active Roast` in the sidebar.
- On Dashboard, choose `View Active Roast`.

## Driving it with verify-fc

Preconditions:

- `verify-fc doctor` has passed.
- The browser route fulfills `/status` with `connected: true`, `machine_id: "__virtual__"`, and `display_name: "Verification mock"`. That is a stand-in, not a roaster. The process listening on 9999 is not this run.

- **Sidebar entry.** Choose `Active Roast`. `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive roast` clicks `nav-roast`. `nav-roast` has `aria-current="page"` and `roast-side-panel` is visible.
- **Phase control.** With the mock connected, the phase starts in preheating, so `roast-ready` (`Roast Ready`) is visible and `roast-charge` is not. If the screen is already in standby, `roast-charge` is visible instead. The drive requires one of those two and records which one in `result.json`. It does not click either button.
- **Dashboard entry.** Not driven. `drive roast` uses only the sidebar. Do not mark `View Active Roast` as verified.
- **Proof.** The command writes `proof/roast/01-roast-screen.png`, `01-roast-screen.aria.txt`, and `result.json` with `control` set to `roast-ready` or `roast-charge`.

`roast-save` has no command here. A proof of a saved roast has to click `Roast Ready`, then `Charge`, end the roast, and see the lot in Roast History, without calling `window.__FC_E2E__`. The mock sidecar does not establish that journey. Report `roast-save` as not verified.

## Gotchas

- `window.__FC_E2E__.forceChargedSession` skips the buttons. A screen reached that way is not a user path.
- The sidebar collapses while Active Roast is open. `nav-roast` stays addressable by test id.
- Port 9999 belongs to whatever the user already started. This drive must not open a socket to it. `drive/sidecar-route.ts` fulfills every `9999` request and does not call `route.continue()`.
- A fulfilled `/temperatures` body is not a bean-temperature reading from a machine.
- There is no `/roast` route.
