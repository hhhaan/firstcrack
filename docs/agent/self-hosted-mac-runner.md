# Self-hosted Mac runner

GitHub still schedules the work and stores the secrets. This Mac only runs the macOS build job of the [release](../../.github/workflows/release.yml) and [cache warming](../../.github/workflows/warm-release-cache.yml) workflows. Windows, Ubuntu, pull request and deployment jobs stay on GitHub's machines.

Every release picks its Mac before tagging. The [release command](../../scripts/release.mjs) stores the choice in the repository variable `MAC_RUNNER`, which holds a runner label.

| Command | Mac build |
| --- | --- |
| `pnpm release patch` | This Mac if its runner is online and port 9999 is free. Otherwise GitHub's Mac |
| `pnpm release patch --mac=github` | GitHub's Mac |
| `pnpm release patch --mac=local` | This Mac. Stops before tagging if it is unavailable |

With the variable unset, both workflows use `macos-latest`. The weekly cache warming always uses GitHub's Mac, so the fallback build stays warm.

## Rules

- Use a separate standard macOS account named `runner`. The hosted image uses `/Users/runner`, and the prebuilt Python and the Rust cache depend on that path.
- The `runner` account can still read any world-readable file in other home directories. Run `chmod 700 ~` in the main account to close that.
- Do not route pull request jobs here. Their install and build scripts would run on a machine that outlives the job.
- Do not register this runner while the repository is public.
- Quit First Crack and `pnpm tauri dev` before a release build. The app and the sidecar smoke test both use port 9999. Starting the app during the test kills the tested sidecar.
- Never release-build on this Mac while it is logging a roast.

## Set up

1. From an administrator account, create the account. The command asks for a new password.

   ```bash
   sudo sysadminctl -addUser runner -fullName "CI runner" -home /Users/runner -password -
   ```

2. Log in to `runner` once from the macOS login window, then switch back.

3. From the administrator account, install the Python build that `actions/setup-python` expects. Its installer needs `sudo`, which the `runner` account does not have. This adds Python 3.13 system-wide and may change the `Current` framework link.

   ```bash
   cd "$(mktemp -d)"
   curl -fLO https://github.com/actions/python-versions/releases/download/3.13.17-39711892467/python-3.13.17-darwin-arm64.tar.gz
   tar xzf python-3.13.17-darwin-arm64.tar.gz
   sudo mkdir -p /Users/runner/hostedtoolcache
   sudo env AGENT_TOOLSDIRECTORY=/Users/runner/hostedtoolcache bash ./setup.sh
   sudo chown -R runner:staff /Users/runner/hostedtoolcache /Library/Frameworks/Python.framework/Versions/3.13
   ```

4. From an account signed in to `gh`, print a registration token. It expires after one hour.

   ```bash
   gh api -X POST repos/hhhaan/firstcrack/actions/runners/registration-token --jq .token
   ```

5. In a terminal inside the `runner` login session, install the runner. Paste the token when asked.

   ```bash
   mkdir -p ~/actions-runner ~/work ~/.npm-global && cd ~/actions-runner
   curl -fLO https://github.com/actions/runner/releases/download/v2.339.1/actions-runner-osx-arm64-2.339.1.tar.gz
   echo "7858ee3f0b31047857e4d2a5ab1858ac57dc585152033cc3c806434376826962  actions-runner-osx-arm64-2.339.1.tar.gz" | shasum -a 256 -c || exit 1
   tar xzf actions-runner-osx-arm64-2.339.1.tar.gz
   printf '%s\n' NPM_CONFIG_PREFIX=/Users/runner/.npm-global AGENT_TOOLSDIRECTORY=/Users/runner/hostedtoolcache > .env
   export PATH="$HOME/.npm-global/bin:/opt/homebrew/bin:$PATH"
   ./config.sh --url https://github.com/hhhaan/firstcrack --name first-crack-mac --labels first-crack-mac --work /Users/runner/work
   ./svc.sh install && ./svc.sh start
   ```

6. Confirm that the runner is `online`.

   ```bash
   gh api repos/hhhaan/firstcrack/actions/runners --jq '.runners[] | {name, status}'
   ```

7. Push the workflow change to main first. A dispatched run reads the workflow on GitHub. Then turn the switch on and rehearse. Cache warming compiles the release build and smoke-tests the sidecar. It does not sign or publish. The first command deletes the cached sidecar so that the Python steps run too.

   ```bash
   gh cache list --key sidecar-aarch64-apple-darwin- --json id --jq '.[].id' | xargs -n1 gh cache delete
   gh variable set MAC_RUNNER --body first-crack-mac
   gh workflow run warm-release-cache.yml
   ```

8. Check that the macOS job ran on `first-crack-mac` and that `Build sidecar binary` was not skipped.

   ```bash
   gh run view "$(gh run list -w warm-release-cache.yml -L 1 --json databaseId --jq '.[0].databaseId')" --json jobs --jq '.jobs[] | {name, conclusion, sidecar: (.steps[] | select(.name == "Build sidecar binary") | .conclusion)}'
   gh api "repos/hhhaan/firstcrack/actions/runs/$(gh run list -w warm-release-cache.yml -L 1 --json databaseId --jq '.[0].databaseId')/jobs" --jq '.jobs[] | {name, runner_name}'
   ```

Signing, notarization and DMG packaging run for the first time in the next release. Publishing waits for that build to succeed.

## Operate

- The service is a LaunchAgent. After a reboot, log in to `runner` and switch back.
- The Mac must be awake. While it sleeps, jobs routed to it wait in the queue.
- If this Mac goes to sleep or offline after the tag, the job waits. Wake the Mac, or run `gh variable set MAC_RUNNER --body macos-latest`, cancel the waiting run and re-run its failed jobs.
- Re-running an old release uses the workflow from its tag. Tags made before this switch existed still build on GitHub's Mac.
- Setup, CI gate, migration and publishing still run on GitHub's Ubuntu machines. A billing block there still stops a release.
- Keep at least 30 GB free. Each release build compiles into a clean checkout under `/Users/runner/work`.
- Keep Xcode close to the version on GitHub's current macOS image. The SDK version can change the look of the window.
