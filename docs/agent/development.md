# Verification and releases

## Pick a check

| Change | Local check | What it covers |
| --- | --- | --- |
| Documentation | `pnpm check:docs` after staging new files | [Task index](../README.md) coverage and links to tracked files |
| Frontend | `pnpm test <suite>` and `pnpm typecheck` | Affected behavior and types |
| Machine protocol | `pnpm verify:sidecar` and `pnpm check:registry` | Python tests and registry consistency |
| GitHub Actions | `pnpm check:actions` and `pnpm check:zizmor` | Workflow syntax, shell checks and workflow security |
| Cross-cutting work | `pnpm verify:all` | [Full local verification](../../scripts/verify.mjs) |

The [commit hook](../../.husky/pre-commit) checks staged release versions and migration types when applicable, then runs lint-staged. Biome can rewrite and re-stage files. Secretlint checks staged content.

The [push hook](../../.husky/pre-push) runs `pnpm verify:push` using outgoing Git refs. A clean, known range containing only `README.md`, `AGENTS.md`, `CONTEXT.md` and Markdown under `docs/` runs just the documentation check. Scoped frontend changes use related tests. Dirty trees, new branches and uncertain ranges trigger full verification.

Run `pnpm types:gen` to regenerate database types and convenience aliases. Like setup, this uses Bash and requires an installed Supabase CLI on the development PATH. The CLI must resolve to an absolute executable file; shell function overrides and relative or empty PATH entries that resolve it through the working directory are rejected. Generation writes a temporary file beside the destination and replaces it only after the CLI succeeds with nonempty output and aliases are appended. Failed generation, including the optional setup step, preserves the existing types and removes temporary output. `node scripts/append-db-aliases.mjs` still appends aliases to the default types file; the fixed `--stdout` option emits aliases for the generator's shell redirection without accepting a destination path. Other arguments are rejected.

## Hook exceptions

Local skips leave remote workflow filters unchanged. Skipped checks remain unverified.

- Use `SKIP_TYPES_GEN=1 git commit` only for RLS or GRANT changes that leave generated types unchanged.
- Reserve `SKIP_VERIFY=1 git push` for emergency hotfixes or work already tested locally with CI as the gate. Never use it to hide failures or push untested changes to main.
- Prefer a targeted skip. Use `--no-verify` only as a last resort when the hook environment is broken.

## Remote checks

- The [documentation workflow](../../.github/workflows/docs.yml) runs on pull requests to main and pushes to main. It covers code-only renames that break links and runs even when Markdown-only changes skip [application CI](../../.github/workflows/ci.yml).
- Application CI uses [changed areas](../../scripts/ci-changed-areas.mjs) for PR checks on Rust, sidecar and Edge code. Shared CI changes or an uncertain diff run all three. On main, sidecar and Edge checks always run. The Rust job (native tests and Clippy, on Windows) runs only when Rust files changed since the last main commit whose CI passed. The release gate accepts a Rust job that was skipped this way. The Mac runs the native tests in the [release build](../../.github/workflows/release.yml), so a macOS-only failure appears after the tag and stops that release before migrations and publishing. Fix it and release the next version. CI does not lint macOS-only Rust code.
- The PR `test` job [selects](../../scripts/verify.mjs) the tests that import a changed file, plus every test that reads files from disk. Root config or dependency changes, removals, renames and an uncertain diff run the full suite. Main always runs the full suite, so a failure the selection missed appears after the merge.
- The [Edge deployment workflow](../../.github/workflows/deploy-edge-functions.yml) probes deployed functions. The [scheduled secret scan](../../.github/workflows/gitleaks.yml) covers the current tree and recent history.

## Release a desktop version

The release smoke test checks sidecar startup and `/status`. Serial ports, sockets and native drivers still need platform-specific testing.

The [release command](../../scripts/release.mjs) creates a commit and tag and pushes both atomically. Run it only for an authorized release. Start from a clean main checkout at `origin/main` and confirm the [required CI results](../../scripts/check-release-ci.mjs) on that commit. The documentation job alone cannot satisfy release preflight.

After preflight passes, the bump commit records `CI-Parent: <sha>` and [application CI](../../.github/workflows/ci.yml) skips it. The release gate then reads that parent's checks, but only if the [bump check](../../scripts/release-commit.mjs) finds nothing except version lines changed. `--force` leaves the marker out, so CI runs on the bump commit itself.

Use `pnpm release patch`, `pnpm release minor`, `pnpm release major` or an explicit `pnpm release <major.minor.patch>`. The baseline is the greater of the package version and the highest local or remote release tag. The target must exceed that baseline and the tag must be unused. `--force` skips preflight only. The command builds the Mac app on [our own Mac](self-hosted-mac-runner.md) when it is available and on GitHub's Mac otherwise. Use `--mac=local` or `--mac=github` to choose.

The [version script](../../scripts/version-bump.mjs) keeps [Tauri](../../src-tauri/tauri.conf.json), [package.json](../../package.json) and [Cargo.toml](../../src-tauri/Cargo.toml) in sync. The tag determines the version in the [desktop release workflow](../../.github/workflows/release.yml).
