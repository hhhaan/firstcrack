#!/bin/bash
# Runs CI's Linux jobs on this Mac, each in a new container inside a Linux VM that sees none of the Mac's files.
# Run from your own account, signed in to gh. See docs/agent/self-hosted-linux-runner.md.
set -euo pipefail

REPO=hhhaan/firstcrack
LABEL=first-crack-linux
VM=first-crack-ci
RUNNER_VERSION=2.339.1
RUNNER_SHA=e281e58381a03c67a5f4387b0323ac57c879e24872a46e14570b1ef0690f49d0
UBUNTU_IMAGE=ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
VM_IMAGE=https://cloud-images.ubuntu.com/releases/noble/release-20261213/ubuntu-24.04-server-cloudimg-arm64.img
VM_IMAGE_SHA=ea34206e23c020547e9545654f3ac9369bfd6e02b5d29e0686b143a14cbe73a7
STATE=$HOME/.first-crack-ci
AGENT=com.firstcrack.ci-linux-runner
PLIST=$HOME/Library/LaunchAgents/$AGENT.plist
export PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin

step() { printf '\n== %s\n' "$1"; }
in_vm() { limactl shell --workdir / "$VM" "$@"; }
vm_status() { limactl list --format '{{.Status}}' "$VM" 2>/dev/null || true; }
online_runners() {
    gh api "repos/$REPO/actions/runners?per_page=100" \
        --jq "[.runners[] | select(.status == \"online\" and any(.labels[]; .name == \"$LABEL\"))] | length"
}
unload_agent() {
    launchctl bootout "gui/$(id -u)/$AGENT" 2>/dev/null || true
    # bootout can return first, and loading the agent again then fails.
    for _ in $(seq 1 20); do
        launchctl print "gui/$(id -u)/$AGENT" >/dev/null 2>&1 || return 0
        sleep 1
    done
}

setup() {
    local slots=${1:-2}
    [[ $slots =~ ^[1-3]$ ]] || { echo "Choose 1, 2 or 3 runners." >&2; exit 1; }
    [ "$(uname -sm)" = "Darwin arm64" ] || { echo "This needs an Apple Silicon Mac." >&2; exit 1; }
    [ "$(gh api "repos/$REPO" --jq .private)" = true ] || { echo "$REPO must be private." >&2; exit 1; }
    command -v limactl >/dev/null || { step "Installing Lima"; brew install lima; }

    # Setup replaces the whole VM, so running it again also updates it or changes its size.
    if [ -n "$(vm_status)" ]; then
        stop
        limactl delete --force "$VM"
    fi

    step "Creating the VM"
    mkdir -p "$STATE"
    # plain: no shared folders, no port forwarding and no guest agent.
    cat >"$STATE/vm.yaml" <<YAML
vmType: vz
plain: true
cpus: $((slots * 2))
memory: $((slots * 4))GiB
disk: $((20 + slots * 10))GiB
images:
  - location: $VM_IMAGE
    arch: aarch64
    digest: sha256:$VM_IMAGE_SHA
YAML
    limactl create --tty=false --name="$VM" "$STATE/vm.yaml"
    limactl start --tty=false "$VM"

    step "Installing Docker in the VM"
    in_vm sudo bash -s <<'VM_SETUP'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
# Jobs reach the internet only: not this VM, the Mac, the roaster or anything else on the local network.
# Docker fails to start if a rule cannot be added.
mkdir -p /etc/systemd/system/docker.service.d
cat >/etc/systemd/system/docker.service.d/firewall.conf <<'UNIT'
[Service]
ExecStartPost=/usr/local/sbin/ci-firewall
UNIT
cat >/usr/local/sbin/ci-firewall <<'FIREWALL'
#!/bin/sh
set -e
add() { iptables -C "$@" 2>/dev/null || iptables -I "$@"; }
add INPUT -i docker0 -j DROP
for net in 10.0.0.0/8 100.64.0.0/10 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16; do
    add DOCKER-USER -i docker0 -d "$net" -j DROP
done
FIREWALL
chmod 755 /usr/local/sbin/ci-firewall
apt-get update -q
apt-get install -qy --no-install-recommends docker.io iptables
systemctl enable docker
systemctl restart docker
iptables -C DOCKER-USER -i docker0 -d 192.168.0.0/16 -j DROP
VM_SETUP

    step "Building the job image"
    in_vm sudo docker build --pull -t "$LABEL" - <<DOCKERFILE
FROM $UBUNTU_IMAGE
RUN apt-get update && apt-get install -y --no-install-recommends \\
        ca-certificates curl file git jq libatomic1 python3 unzip xz-utils zstd \\
        libbz2-1.0 libffi8 libicu74 libkrb5-3 liblttng-ust1t64 liblzma5 libreadline8t64 libsqlite3-0 libssl3t64 zlib1g \\
    && rm -rf /var/lib/apt/lists/* \\
    && useradd --create-home --shell /bin/bash runner
USER runner
WORKDIR /home/runner
RUN curl -fsSL -o runner.tar.gz https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/actions-runner-linux-arm64-$RUNNER_VERSION.tar.gz \\
    && echo "$RUNNER_SHA  runner.tar.gz" | sha256sum -c - \\
    && tar xzf runner.tar.gz \\
    && rm runner.tar.gz
DOCKERFILE

    # The service runs a copy, so switching branches in the checkout does not change it.
    install -m 700 "$0" "$STATE/run.sh"
    echo "$slots" >"$STATE/slots"
    start
}

start() {
    [ -f "$STATE/slots" ] || { echo "Run setup first." >&2; exit 1; }
    step "Starting the runners"
    unload_agent
    mkdir -p "$(dirname "$PLIST")"
    cat >"$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$AGENT</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$STATE/run.sh</string><string>run</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>60</integer>
<key>StandardOutPath</key><string>$STATE/run.log</string>
<key>StandardErrorPath</key><string>$STATE/run.log</string>
</dict></plist>
XML
    : >"$STATE/run.log"
    launchctl bootstrap "gui/$(id -u)" "$PLIST"

    # CI moves here only after GitHub sees a runner. Until then jobs would wait in the queue.
    for _ in $(seq 1 36); do
        if [ "$(online_runners)" -gt 0 ]; then
            gh variable set CI_RUNNER --repo "$REPO" --body "$LABEL"
            echo "CI now uses this Mac."
            return
        fi
        sleep 5
    done
    echo "No runner came online, so CI stays on GitHub. See $STATE/run.log." >&2
    exit 1
}

stop() {
    step "Stopping the runners"
    gh variable set CI_RUNNER --repo "$REPO" --body ubuntu-latest ||
        echo "Could not move CI back to GitHub. Set CI_RUNNER to ubuntu-latest yourself." >&2
    unload_agent
    rm -f "$PLIST"
    [ "$(vm_status)" != Running ] || limactl stop "$VM"
}

# One runner: ask GitHub for a single-use registration, run one job in a new container, repeat.
# The GitHub login stays on the Mac. The VM only receives the single-use registration.
serve() {
    local slot=$1 jit
    while [ "$(vm_status)" = Running ]; do
        in_vm sudo docker rm -f "ci-$slot" >/dev/null 2>&1 || true
        if jit=$(gh api -X POST "repos/$REPO/actions/runners/generate-jitconfig" \
            -f "name=$LABEL-$slot-$(date +%s)" -F runner_group_id=1 -f "labels[]=$LABEL" -f work_folder=_work \
            --jq .encoded_jit_config) &&
            printf '%s\n' "$jit" | in_vm sudo docker run --rm -i --name "ci-$slot" \
                --cpuset-cpus "$((slot * 2))-$((slot * 2 + 1))" --memory 3500m --pids-limit 4096 \
                --cap-drop ALL --security-opt no-new-privileges --dns 1.1.1.1 --dns 8.8.8.8 "$LABEL" \
                bash -c 'read -r ACTIONS_RUNNER_INPUT_JITCONFIG && export ACTIONS_RUNNER_INPUT_JITCONFIG && exec ./run.sh'; then
            sleep 2
        else
            sleep 30
        fi
    done
}

# The LaunchAgent runs this. It exits when the VM is down, and launchd starts it again.
run() {
    local slot
    [ "$(vm_status)" = Running ] || limactl start --tty=false "$VM"
    for ((slot = 0; slot < $(cat "$STATE/slots"); slot++)); do
        serve "$slot" &
    done
    wait
    exit 1
}

status() {
    echo "CI_RUNNER: $(gh variable get CI_RUNNER --repo "$REPO" 2>/dev/null || echo 'unset (GitHub)')"
    echo "VM: $(vm_status)"
    echo "Runners online: $(online_runners)"
}

remove() {
    stop
    limactl delete --force "$VM"
    rm -rf "$STATE"
}

case "${1:-}" in
    setup) setup "${2:-}" ;;
    start | stop | status | remove | run) "$1" ;;
    *) echo "Usage: $0 setup [1|2|3] | start | stop | status | remove" >&2; exit 1 ;;
esac
