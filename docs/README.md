# First Crack documentation

## Roasting and machines

| Task | Guide |
| --- | --- |
| Check BT thresholds, measurement units and automatic phase marks | [Automatic detection](agent/auto-charge-detection.md) |
| Choose the batch behind a profile | [Source roast](agent/profile-source-roast.md) |
| Explain a replayed heat command | [Replay Assist](replay-assist-guide.md) |
| Compare a live wait with a saved batch | [BBP timeline](agent/bbp-viewing.md) |
| Save or edit a roast, preserve its curve or trace a stock deduction | [Roast save and stock](agent/active-roast-save.md) |
| Check sensor fields, connections or machine commands | [Sidecar HTTP reference](sidecar-api.md) |
| Replay a machine read failure (`pnpm repro`) or automatic Charge/Drop decision (`pnpm repro:auto`) | [fc-repro](../.agents/skills/fc-repro/SKILL.md) |
| Diagnose a failed machine connection or answer a customer who cannot connect | [Machine connection](agent/machine-connection.md) |
| Set up a Phidget sensor | [Phidget drivers](phidget-driver-setup.md) |
| Import graph and machine settings | [Settings import](roasting-settings-import.md) |

## Data and integrations

| Task | Guide |
| --- | --- |
| Locate the code that writes stock | [Ledger entry points](agent/inventory-ledger.md) |
| Change stock accounting or prevent duplicate deductions | [Inventory architecture](inventory-architecture.md) |
| Change a production plan, recurrence or planned batch | [Schedule and plan writes](agent/schedule-plan.md) |
| Manage sales channels, order fulfillment or cancellation | [Sales channels and orders](agent/sales-channels-orders.md) |
| Resolve workspace identity and permissions | [Workspace and auth](agent/workspace-auth.md) |
| Change a migration or Edge Function | [Supabase rules and catalog](../supabase/AGENTS.md) |
| Change the MCP OAuth flow | [First Crack MCP](agent/firstcrack-mcp.md) |
| Validate a Cropster XLS import | [Cropster import](agent/cropster-import.md) |
| Use MCP for inventory or production | [MCP inventory and production](agent/mcp-inventory-production.md) |
| Configure roast notifications | [Slack notifications](agent/roast-slack-notifications.md) |
| Check trial eligibility | [Trial event](agent/trial-event.md) |

## Development and operations

| Task | Guide |
| --- | --- |
| Check a change, handle a hook exception or release the desktop app | [Verification and releases](agent/development.md) |
| Rewrite a module from a clean-room spec ([overview](agent/cleanroom/README.md)) | [Auto Charge/Drop](agent/cleanroom/auto-charge-drop.md), [Kaleido](agent/cleanroom/kaleido.md), [Probat WS](agent/cleanroom/probat-ws.md), [Center 301](agent/cleanroom/center301.md) |
| Run browser tests | [End-to-end tests](../e2e/README.md) |
| Check supported desktop platforms | [Desktop support](agent/desktop-support.md) |
| Build the tablet app | [Mobile build notes](MOBILE.md) |
| Add queries, invalidate caches or persist settings | [Data fetching and client state](agent/data-fetching.md) |
| Style the UI | [Design tokens](../DESIGN.md) |
| Change panel sizing | [Resizable panels](agent/panel-resize.md) |
| Report a failure once | [Sentry by runtime](agent/sentry.md) |

## Research and proposals

These documents describe options and assumptions. Check the current guides and implementation before using a proposal as a requirement.

- Roasting research covers [Drop spike filtering](research/auto-discharge-spike-filter-findings.md), [active screen customization](agent/active-roast-customization-research.md), [batch numbering](agent/roast-batch-numbering-research.md), [IKAWA integration](agent/ikawa-integration-research.md) and [Loring connection](research/loring-connection-2026-12-14.md).
- Settings research covers [Artisan](research/artisan-settings-import-feasibility.md), [Cropster and Firescope](research/cropster-firescope-import-feasibility.md) and [Rust import options](research/rust-roasting-settings-import-assessment.md).
- Commercial proposals include the [integrations catalog](pricing/07-integrations-catalog.md), [regional POS comparisons](agent/pos-openapi-integrations.md) and [Toss Place plan](agent/toss-place-integration.md).

## Historical reviews and plans

- Architecture reviews include [domain boundaries](domain-architecture-code-review.md), [abstraction costs](abstraction-roi.md), [hotspots](agent/architecture-hotspot-audit.md) and [page ownership](agent/fsd-page-first-inventory.md).
- Earlier design work includes [quality fields](superpowers/specs/2026-10-31-quality-section-design.md), [green inventory valuation](superpowers/specs/2026-07-21-green-inventory-asset-valuation-design.md), [sidecar readiness design](superpowers/specs/2026-09-06-sidecar-startup-readiness-design.md) and its [implementation plan](superpowers/plans/2026-09-06-sidecar-startup-readiness.md).
- The [July 2026 documentation survey](agent/gap-inventory.md) records the coverage at that time.

## Maintaining this index

1. Keep terms in the [glossary](../CONTEXT.md) and shared rules in [AGENTS.md](../AGENTS.md). Update the existing guide for a behavior change. Add a cross-link only if it helps complete the task.
2. List each shared Markdown file under `docs/` here once. Keep private notes local. For shared files outside the paths allowed by [Git exclusions](../.gitignore), add a narrow exception and stage the file.
3. Run `pnpm check:docs` after staging. It checks index coverage and local file targets. Review heading anchors, external URLs and behavioral claims separately.
