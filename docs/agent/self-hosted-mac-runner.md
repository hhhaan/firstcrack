# Self-hosted Mac runner

GitHub still schedules the work and stores the secrets. This Mac only runs the macOS build job of the [release](../../.github/workflows/release.yml) and [cache warming](../../.github/workflows/warm-release-cache.yml) workflows. Windows, Ubuntu, pull request and deployment jobs stay on GitHub's machines.

Every release picks its Mac before tagging. The [release command](../../scripts/release.mjs) stores the choice in the repository variable `MAC_RUNNER`, which holds a runner label.

| Command | Mac build |
| --- | --- |
| `pnpm release patch` | This Mac if its runner is online and port 9999 is free. Otherwise GitHub's Mac |
| `pnpm release patch --mac=github` | GitHub's Mac |
| `pnpm release patch --mac=local` | This Mac. Stops before tagging if it is unavailable |

With the variable unset, both workflows use `macos-latest`. The weekly cache warming covers Windows only, so a build on GitHub's Mac may compile from scratch and take a few minutes longer.

## Rules

- Use a separate standard macOS account named `runner`. The hosted image uses `/Users/runner`, and the prebuilt Python and the Rust cache depend on that path.
- The `runner` account can still read any world-readable file in other home directories. Run `chmod 700 ~` in the main account to close that.
- Do not route pull request jobs here. Their install and build scripts would run on a machine that outlives the job.
- Do not register this runner while the repository is public.
- Quit First Crack and `pnpm tauri dev` before a release build. The app and the sidecar smoke test both use port 9999. Starting the app during the test kills the tested sidecar.
- Never release-build on this Mac while it is logging a roast.

## Set up

1. From your administrator account, signed in to `gh`, run the [setup script](../../scripts/setup-mac-runner.sh). It asks for your Mac password, then for a new password for the `runner` account. It creates the account, installs Python 3.13, Apple's signing certificate authority and the runner, and registers the runner. Run it again if it stops halfway.

   ```bash
   bash scripts/setup-mac-runner.sh
   ```

2. Log in to `runner` once from the macOS login window, then switch back. The runner starts with that login.

3. Confirm that the runner is `online`.

   ```bash
   gh api repos/hhhaan/firstcrack/actions/runners --jq '.runners[] | {name, status}'
   ```

4. Push the workflow change to main first. A dispatched run reads the workflow on GitHub. Then turn the switch on and rehearse. Cache warming runs the native tests, compiles the release build and smoke-tests the sidecar. It does not sign or publish. The first command deletes the cached sidecar so that the Python steps run too.

   ```bash
   gh cache list --key sidecar-aarch64-apple-darwin- --json id --jq '.[].id' | xargs -n1 gh cache delete
   gh variable set MAC_RUNNER --body first-crack-mac
   gh workflow run warm-release-cache.yml
   ```

5. Check that the macOS job ran on `first-crack-mac` and that `Build sidecar binary` was not skipped.

   ```bash
   gh run view "$(gh run list -w warm-release-cache.yml -L 1 --json databaseId --jq '.[0].databaseId')" --json jobs --jq '.jobs[] | {name, conclusion, sidecar: (.steps[] | select(.name == "Build sidecar binary") | .conclusion)}'
   gh api "repos/hhhaan/firstcrack/actions/runs/$(gh run list -w warm-release-cache.yml -L 1 --json databaseId --jq '.[0].databaseId')/jobs" --jq '.jobs[] | {name, runner_name}'
   ```

To rehearse signing and installers too, run it with `-f bundle=true` on any branch (`--ref`). It keeps a notarized Mac app and an MSI as run artifacts for three days, upgrades the published Windows release to that MSI on the runner, and publishes nothing. The version stays the same as the current release.

Without that rehearsal, sidecar signing, app signing, notarization and DMG packaging run for the first time in the next release. Publishing waits for that build to succeed. DMG packaging arranges the window through Finder. macOS asks once whether the runner may control Finder. It shows that prompt only while the `runner` session is on screen, and otherwise the build fails with `Not authorised to send Apple events to Finder`. Switch to `runner` before the first packaging build, click Allow within two minutes, then switch back. Later builds work in the background.

## Operate

- The service is a LaunchAgent. After a reboot, log in to `runner` and switch back.
- The Mac must be awake. While it sleeps, jobs routed to it wait in the queue.
- If this Mac goes to sleep or offline after the tag, the job waits. Wake the Mac, or run `gh variable set MAC_RUNNER --body macos-latest`, cancel the waiting run and re-run its failed jobs.
- Re-running an old release uses the workflow from its tag. Tags made before this switch existed still build on GitHub's Mac.
- Setup, CI gate, migration and publishing still run on GitHub's Ubuntu machines. A billing block there still stops a release.
- Keep at least 30 GB free. Each release build compiles into a clean checkout under `/Users/runner/work`.
- Keep Xcode close to the version on GitHub's current macOS image. The SDK version can change the look of the window.
