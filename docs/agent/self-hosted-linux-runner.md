# Self-hosted Linux runner

GitHub schedules the work. This Mac runs four CI jobs of the [CI workflow](../../.github/workflows/ci.yml): `check`, `test`, `sidecar` and `edge-check`. They use most of the paid minutes of a pull request or a push to `main`. The short scans, Windows tests, deployments and releases stay on GitHub's machines. The [Mac runner](self-hosted-mac-runner.md) for release builds is separate.

The repository variable `CI_RUNNER` holds the runner label. With the variable unset, all four jobs run on `ubuntu-latest`. Dependabot's pull requests always do, because they install packages nobody has reviewed.

## Isolation

- Jobs run in a Linux VM made with [Lima](https://lima-vm.io). It has no shared folders, so a job cannot read files on the Mac.
- Each job gets a new container without root rights. The container is deleted afterwards.
- Containers reach the internet only. The VM drops traffic to the Mac and to local networks, where the roaster is.
- The GitHub login stays on the Mac. The VM receives a registration that works for one job.

Do not register this runner while the repository is public. Do not route jobs with signing, deployment or service role secrets here.

## Size

| Runners | VM CPU | VM memory | VM disk limit | Mac |
| --- | --- | --- | --- | --- |
| 1 | 2 cores | 4 GB | 30 GB | 16 GB memory, 60 GB free |
| 2 (default) | 4 cores | 8 GB | 40 GB | 16 GB memory, 24 GB is better, 70 GB free |
| 3 | 6 cores | 12 GB | 50 GB | 32 GB memory, 80 GB free |

The free space includes 30 GB for a release build.

## Set up

The workflow change must be on `main` first. Run the [script](../../scripts/ci-linux-runner.sh) from your own account, signed in to `gh`, with Homebrew installed. Pass `1` or `3` for another number of runners.

```bash
bash scripts/ci-linux-runner.sh setup
```

It creates the VM, builds the job image and starts the runners. It sets `CI_RUNNER` only after GitHub sees a runner online. If that fails, CI stays on GitHub.

## Operate

| Command | Effect |
| --- | --- |
| `bash scripts/ci-linux-runner.sh stop` | Moves CI back to GitHub and stops the VM. Cancels a running job |
| `bash scripts/ci-linux-runner.sh start` | Starts the VM and moves CI here |
| `bash scripts/ci-linux-runner.sh status` | Shows the switch, the VM and the runners online |
| `bash scripts/ci-linux-runner.sh remove` | Stops and deletes the VM |

- Run `stop` before logging a roast on this Mac. With 16 GB of memory, also run it before a release build.
- The Mac must be awake and logged in. While it sleeps, jobs wait in the queue. Run `stop`, cancel the waiting run and re-run its jobs to use GitHub.
- The runners start again after a login until you run `stop`.
- Run `setup` again to change the number of runners or after a version in the script changes. It replaces the VM.
- GitHub refuses runners that are too old. If jobs stay queued while `status` shows none online, check `~/.first-crack-ci/run.log`, then raise `RUNNER_VERSION` and `RUNNER_SHA` in the script.
