---
name: fc-ship
description: >-
  Use when shipping First Crack from main, or when the user says fc:ship,
  /fc:ship, /fc-ship, "릴리스", "pnpm release", or "CI 성공하면 릴리스".
  First Crack repo only.
---

# fc:ship

Ship the desktop app from `main`. Green main-push CI, then `pnpm release`. The release script owns the version bump, commit, tag, and atomic push. Do not reimplement it.

Default bump is `patch`. Use `minor` or `major` only when the user names that bump. An explicit `major.minor.patch` is `pnpm release <version>`.

## Stop

- Not this repo, or not `main`.
- Tracked changes are uncommitted (`git status --porcelain` lines other than `??`). Say so. Do not commit them as part of ship.
- `HEAD` is behind `origin/main`. Merge `origin/main` first, then ship that result. No force-push.
- A required workflow is red. Fix, push, wait for the new SHA. Do not tag the red SHA.
- Do not pass `--force`. Do not set `SKIP_VERIFY` yourself.

`scripts/check-release-ci.mjs` checks only the required jobs. This skill checks more. The `CI` workflow and `React Doctor` must both finish `success` on the SHA you tag.

## Wait

If `HEAD` is ahead of `origin/main`, push `main` first. The SHA you wait on is the SHA you will tag.

```bash
bash .agents/skills/fc-ship/scripts/wait-main-ci.sh "$(git rev-parse HEAD)"
```

Run it with the monitor tool. It stays silent until it prints `DONE` or `FAILED`.

On `FAILED`: open that job's log, fix the cause, commit, push, and run the waiter on the new SHA. Repeat until `DONE`.

The waiter watches `CI` only. Confirm `React Doctor` on the same SHA yourself:

```bash
gh run list --commit "$(git rev-parse HEAD)" --json name,status,conclusion
```

## Mac

`pnpm release` builds on this Mac when its runner is online and port 9999 is free, and on GitHub's Mac otherwise. Before releasing, check the port:

```bash
lsof -nP -iTCP:9999 -sTCP:LISTEN
```

If something listens, ask the user to quit First Crack or `pnpm tauri dev`. Pass `--mac=local` or `--mac=github` when the user names a Mac. Tell the user to keep this Mac awake with the app closed until the build ends, and that the pointer stutters for a minute or two while it compiles. Start heavy local checks after the Mac job ends, because the load makes timing-sensitive tests fail.

## Release

`pnpm release` refuses any porcelain, including untracked files. Move `??` paths outside the repo, run the release, then move them back. Do that restore even when the command fails. Do not delete them.

In zsh, `status` is read-only and `path` is tied to `PATH` (reading into `path` empties `PATH`, then `pnpm`/`tail` are "command not found"). Do not use either as a shell variable.

```bash
aside=$(mktemp -d)
git status --porcelain | awk '/^\?\?/ {print substr($0, 4)}' | while IFS= read -r p; do
  mkdir -p "$aside/$(dirname "$p")"
  mv "$p" "$aside/$p"
done
pnpm release patch
code=$?
if [ -d "$aside" ]; then
  find "$aside" -mindepth 1 -maxdepth 1 -exec mv {} . \;
  rm -d "$aside" 2>/dev/null || true
fi
exit "$code"
```

Use `minor`, `major`, or an explicit version in place of `patch` when the user asked for that. The script fetches `origin/main`, checks `scripts/check-release-ci.mjs`, bumps `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `Cargo.lock`, commits `chore(release): bump version to X`, tags `vX`, and runs `git push --atomic origin main vX`. The script skips the push hook's tests when the commit changes only version lines on a parent that passed CI. With other changes in the commit, the hook runs `pnpm verify:push`. Let it finish.

If preflight fails, stop and quote its message. Do not retry with `--force`.

## Publish

The tag starts the `Release` workflow: Mac and Windows builds, then the production migration, then R2. A failed build stops before the migration, so users keep the old version. Watch the run in the background. A clean run takes about 8 to 10 minutes.

It is published when the run is `success` and this prints the new version:

```bash
curl -s "https://dl.firstcrackiscoming.com/releases/latest.json?t=$RANDOM" | jq -r .version
```

If a job fails, read its log and tell the user the cause and that nothing was published.

- **Machine or permission cause:** fix it, wait for the whole run to complete, then `gh run rerun <run-id> --failed`. This keeps the version and reuses the build that passed.
- **Code cause:** a re-run builds the same tag. Fix on `main`, wait for green CI and release the next version.
- **This Mac cannot finish:** ask the user before moving to GitHub's Mac. On a yes, run `gh variable set MAC_RUNNER --body macos-latest`, then re-run the failed jobs.

| Mac log | Fix |
| --- | --- |
| `unable to build chain to self-signed root` | Apple's intermediate certificate is missing. The user runs `scripts/setup-mac-runner.sh` again |
| `Not authorised to send Apple events to Finder` or `AppleEvent timed out` | Finder permission. The user allows it with the `runner` session on screen |

Runner setup and operation: [self-hosted Mac runner](../../../docs/agent/self-hosted-mac-runner.md).

## Report

Version, release commit, tag and the `Release` run URL once tagged. Then the published version, or the failed job and its cause.
