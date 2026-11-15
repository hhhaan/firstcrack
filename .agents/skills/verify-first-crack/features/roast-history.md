# Roast history

Roast history lists completed roasts. On an account with no saved roasts it shows an empty table, not an error.

## Sub-features

- `history-open` opens Roast History from the sidebar.
- `history-empty` shows the empty copy and a zero count.

## How to get to it (user POV)

- Choose `Roast History` in the sidebar.

## Driving it with verify-fc

Preconditions:

- `verify-fc doctor` has passed.
- The stand-in account has no roast sessions. `launch` provides that. Do not insert a session through `MockDb` and treat it as a user action.

- **Open history.** Choose `Roast History`. `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive history` clicks `nav-history`. `nav-history` has `aria-current="page"` and `history-page` is visible.
- **Empty state.** The heading reads `Roast History`. The subtitle reads `0 sessions recorded`. The table reads `No sessions found`.
- **Proof.** The command writes `proof/history/01-empty-history.png`, `01-empty-history.aria.txt`, and `result.json`.

## Gotchas

- `No sessions found` is the empty table copy. A load failure reads `Failed to load sessions. Please try again.` Do not accept the error as the empty state.
- Seeding `MockDb.seedCompletedSession` fabricates a roast the user did not save. This recipe does not do that. A history that only renders seeded rows is not proof of a saved roast.
- There is no `/history` route.
