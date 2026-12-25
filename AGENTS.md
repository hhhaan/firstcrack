# First Crack

Desktop app for roast logging, machine control, inventory and orders.

## Working here

- Use pnpm only. Run `pnpm run setup` on a fresh checkout and `pnpm tauri dev` for the desktop app.
- Look up unfamiliar terms in the [roast glossary](CONTEXT.md). Use the [task index](docs/README.md) on demand.
- Check the applicable safeguards when changing workspace identity, machine commands or writes to roasts, stock, plans or orders. Read only the relevant section.
- Update the owning guide when behavior changes. List new guides in the index and run `pnpm check:docs` after staging.
- After code changes, briefly report what changed and what remains unverified. Skip greetings and restating the diff.
- Stage with `git add`, then `git commit` with your own conventional subject (feat, fix, refactor, docs, style, test or chore, ≤72 characters). Never use `scripts/ai-commit.sh` or gen-cmt. Do not ask for a message.
- Collect finished work as separate local commits on `main` and push them together once the user says to push. Do not open a pull request per fix. Each pull request update and each push to `main` spends paid Actions minutes.
- Open a pull request only for machine control changes or when the user asks. Its Windows tests then run before the change reaches `main`.
- Never push unfinished work under `supabase/functions/` to `main`. That push deploys it to production.

## Protect users and equipment

- Keep secrets out of `VITE_*` and client code. Rotate exposed credentials immediately. Keep service roles, `sales_channel_secrets` and Polar billing fields server-side.
- For R2/S3, use Edge Function presigned URLs only. Verify ownership, scope to one key and expire within five minutes.
- Check the Sentry guide before adding reports. Report each failure once with the runtime helper. Exclude secrets and user data.
- Follow [Supabase rules](supabase/AGENTS.md) for migrations and Edge Functions. Run `supabase db reset --local` with Docker before committing migrations and `pnpm types:gen` for schema changes.
- Preserve sensor noise handling, connection recovery, recorded data and machine safety checks.
- Edit roaster presets only in `src-tauri/sidecar/roaster_registry.py`. Run `pnpm gen:registry` and `pnpm check:registry`, then commit the generated copy.
- Give variants with extra channels separate registry keys. Keep optional reads inside the BT/ET poll. Check the Phidget driver guide before packaging.

## Code boundaries

- Lint owns code style. Put a new style rule in [the ESLint plugin](scripts/eslint-plugin.mjs), `biome.json` or `ruff.toml` with the reason in its message, not in a guide. Never add to `eslint-suppressions.json`. After fixing a suppressed line run `pnpm lint --prune-suppressions` and commit the reduction.
- Prefer clear separation of concerns over a smaller diff. Across slices, import only from lower layers in `shared → entities → features → widgets → views → app`.
- Move common logic to `shared` and compose features in widgets or views.
- Put React Query hooks and network calls in entities or features. Never fetch in effects. Invalidate affected keys after mutations. Do not call `refetch()` for this.
- Use the singleton `settings.json` LazyStore for settings and Zustand for client state. Never persist auth, live roast sessions or sensor state.
- Use a single landscape desktop layout. Wrap Radix in `src/shared/ui` and import wrappers in screens. Keep chart overlays and machine sliders custom. For comboboxes use Radix Popover with a custom list.
- After Radix changes verify a single `@radix-ui/react-focus-scope` with `pnpm why`.
- For multi-field submit forms use react-hook-form with zodResolver, a slice-local schema and a fresh key on open. Keep simple or instant controls local.
- Follow [design tokens](DESIGN.md). Prefer Tailwind utilities and use Lucide icons. Keep native window chrome and tray UI.
- Use Tauri `app.path()` for app paths. Avoid hardcoded paths, string concatenation and assumptions about `HOME` or Unix drivers.

## Verification and releases

- Run affected checks such as `pnpm test <suite>`, `pnpm typecheck`, `pnpm check` or `pnpm verify:sidecar`. Use `pnpm verify:all` for full verification.
- Follow the [development guide](docs/agent/development.md) for hook exceptions and release checks. Keep Intel builds disabled and preserve the last Intel release and its R2 alias.
- Use `pnpm release` only for an authorized release. It updates all three manifests, commits, tags and pushes.

## Wiki

When the personal wiki is mounted, follow `~/wiki/AGENTS.md` and append durable decisions, standing rules and open loops to `~/wiki/log.md` in the same turn. Skip one-off chat, repo-local paths and secrets. Keep shared decisions in the repository.
