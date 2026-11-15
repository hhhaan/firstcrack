# Dashboard

Dashboard is the screen First Crack opens on. It shows a time-of-day greeting and a month switcher that cannot move past the current month.

## Sub-features

- `dashboard-open` shows the greeting and `This month` after load.
- `dashboard-previous` moves the label to the previous calendar month and enables Next month.
- `dashboard-return` returns to `This month` and disables Next month.

## How to get to it (user POV)

- Open the app. Dashboard is the first screen.
- Choose `Dashboard` in the sidebar.

## Driving it with verify-fc

Preconditions:

- `verify-fc doctor` has passed.
- The stand-in account has just loaded, so the open view is Dashboard.

- **Open.** Land on Dashboard. `node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive dashboard` waits until `dashboard-greeting` reads `Good morning`, `Good afternoon`, or `Good evening`, and `dashboard-month-label` reads `This month`. The `Next month` button is disabled.
- **Previous month.** Choose `Previous month`. The same command clicks that button. `dashboard-month-label` matches a short month and a year, such as `Sep 2026`, and is not `This month`. `Next month` is enabled.
- **Return.** Choose `Next month`. The label is `This month` again and `Next month` is disabled.
- **Proof.** The command writes `proof/dashboard/01-this-month.png`, `02-previous-month.png`, `03-back-to-this-month.png`, matching `.aria.txt` files, and `result.json`. The snapshots name the image `First Crack`.

## Gotchas

- The greeting follows the machine clock. Assert the three English phrases, not one of them.
- Next month stays disabled while the label is `This month`. The previous-month lookback stops after 24 months.
- The English previous-month label is the short month and the year (`Sep 2026`), from `toLocaleDateString`. Do not assert a Korean month name. A Korean greeting means the auth seed did not set `fc.language` to `en`.
- There is no `/dashboard` route. Opening `/` after a reload is the Dashboard entry, not a sidebar click.
