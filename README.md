# First Crack

Roastery management desktop app (Cropster alternative): roast profile logging, roast history, green/roasted bean inventory, and order integrations.

Official builds support **Apple Silicon Mac and Windows**. Intel Mac support ended at [v1.3.26](https://dl.firstcrackiscoming.com/releases/1.3.26/First-Crack-1.3.26-x86_64.dmg); existing installations and archived files remain available. See [desktop support](docs/agent/desktop-support.md).

## Stack

- **Desktop**: Tauri v2 (Rust) + React + TypeScript + Vite
- **Sidecar**: Python (aiohttp) — roaster hardware comms (`src-tauri/sidecar/`)
- **Backend**: Supabase (Auth, DB, Edge Functions) + Cloudflare R2 (profile storage)
- **State**: React Query (server) / Zustand (client) / Tauri Store (settings)
- **Quality**: Biome + ESLint + Vitest + pytest

## Getting started

```bash
pnpm run setup    # first time: pnpm install + sidecar venv
pnpm tauri dev    # desktop dev (vite:1420 + sidecar:9999)
pnpm dev          # web-only dev
```

Package manager is **pnpm only**. Do not use npm/yarn.

| Task | Command |
|------|---------|
| Test | `pnpm test` (vitest) / `pnpm test:e2e` (playwright) / `pnpm verify:sidecar` (pytest) |
| Lint / types | `pnpm check` (biome) / `pnpm lint` (eslint) / `pnpm typecheck` |
| Verify | `pnpm verify:push` runs automatically on push. Use `pnpm verify:all` for the full local suite |
| Release build | `pnpm build:sidecar && pnpm tauri build` |
| Version release | `pnpm release patch\|minor\|major` or `pnpm release <x.y.z>` — sync-bump 3 manifests + tag + push |
| Regenerate DB types | `pnpm types:gen` — required after schema migrations |

## Structure

```
src/                  # Frontend — FSD layers (shared → entities → features → widgets → views → app)
src-tauri/            # Tauri Rust shell
src-tauri/sidecar/    # Python sidecar: main.py(HTTP :9999) + manager.py + adapters/
supabase/             # Migrations + Edge Functions (presigned URLs, order sync, payment webhooks, etc.)
scripts/              # setup / build / release / verify scripts
docs/                 # Task index in docs/README.md
```

## Find the right guide

- [Documentation by task](docs/README.md) covers current behavior, operating instructions, research and past decisions.
- [Roasting vocabulary](CONTEXT.md) defines sensor measurements, phase marks, controls and Replay.
- [Contributor instructions](AGENTS.md) cover code boundaries, safety and verification.
