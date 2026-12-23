#!/bin/bash
# Creates the `runner` account on this Mac and registers it as the release runner.
# Run from your administrator account, signed in to gh. It asks for your password (sudo),
# then for a new password for the runner account. Safe to run again after a failure.
# See docs/agent/self-hosted-mac-runner.md.
set -euo pipefail

REPO=hhhaan/firstcrack
LABEL=first-crack-mac
RUNNER_VERSION=2.339.1
RUNNER_SHA=7858ee3f0b31047857e4d2a5ab1858ac57dc585152033cc3c806434376826962
PYTHON_VERSION=3.13.17
PYTHON_URL=https://github.com/actions/python-versions/releases/download/3.13.17-39711892467/python-3.13.17-darwin-arm64.tar.gz
PYTHON_SHA=ab98eea7ceede204219dc05b405b52d81746f83bb1dc54a260ebca2693f5d2ea
# Apple's intermediate that issued our Developer ID certificate. Public, valid until 2031.
APPLE_CA_SHA=f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a
RUNNER_HOME=/Users/runner
TOOLS=$RUNNER_HOME/hostedtoolcache
FRAMEWORK=/Library/Frameworks/Python.framework/Versions

step() { printf '\n== %s\n' "$1"; }
as_runner() { sudo -H -u runner /bin/bash -c "cd ~ && $1"; }

[[ "$(id -u)" -ne 0 ]] || { echo "Run without sudo. The script asks when it needs it." >&2; exit 1; }
[[ "$(uname -m)" = arm64 ]] || { echo "This needs an Apple Silicon Mac." >&2; exit 1; }
[[ "$(gh api "repos/$REPO" --jq .private)" = true ]] || { echo "$REPO must be private." >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

step "Downloading"
curl --proto '=https' --tlsv1.2 -fL --progress-bar -o "$work/python.tar.gz" "$PYTHON_URL"
curl --proto '=https' --tlsv1.2 -fL --progress-bar -o "$work/runner.tar.gz" \
    "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/actions-runner-osx-arm64-$RUNNER_VERSION.tar.gz"
echo "$PYTHON_SHA  $work/python.tar.gz" | shasum -a 256 -c -
echo "$RUNNER_SHA  $work/runner.tar.gz" | shasum -a 256 -c -
curl --proto '=https' --tlsv1.2 -fsSL -o "$work/apple-ca.cer" https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
echo "$APPLE_CA_SHA  $work/apple-ca.cer" | shasum -a 256 -c -

step "Your Mac password (administrator)"
cd /
sudo -v

if ! id runner >/dev/null 2>&1; then
    step "Choose a password for the new runner account. You need it once, to log in."
    sudo sysadminctl -addUser runner -fullName "CI runner" -home "$RUNNER_HOME" -password -
    id runner >/dev/null
fi
[[ -d "$RUNNER_HOME" ]] || sudo createhomedir -c -u runner >/dev/null
if id -Gn runner | tr ' ' '\n' | grep -qx admin; then
    echo "The runner account must not be an administrator." >&2
    exit 1
fi

if ! sudo test -e "$TOOLS/Python/$PYTHON_VERSION/arm64.complete"; then
    step "Installing Python $PYTHON_VERSION for the sidecar build"
    # Leave out the parts that edit shell profiles and replace /usr/local/bin/python3.
    cat >"$work/choices.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><array>
<dict><key>choiceIdentifier</key><string>org.python.Python.PythonProfileChanges-3.13</string><key>choiceAttribute</key><string>selected</string><key>attributeSetting</key><integer>0</integer></dict>
<dict><key>choiceIdentifier</key><string>org.python.Python.PythonUnixTools-3.13</string><key>choiceAttribute</key><string>selected</string><key>attributeSetting</key><integer>0</integer></dict>
</array></plist>
XML
    mkdir "$work/python"
    tar xzf "$work/python.tar.gz" -C "$work/python"
    sed -i '' "s|-applyChoiceChangesXML \$PYTHON_PKG_CHOICES_FILES|-applyChoiceChangesXML '$work/choices.xml'|" "$work/python/setup.sh"
    grep -qF "$work/choices.xml" "$work/python/setup.sh"
    current=$(readlink "$FRAMEWORK/Current" || true)
    sudo rm -rf "$TOOLS/Python/$PYTHON_VERSION"
    # System PATH only: pip runs rustc when it finds one, and as root that leaves a ~/.rustup the runner cannot write.
    (cd "$work/python" && sudo env PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$RUNNER_HOME" AGENT_TOOLSDIRECTORY="$TOOLS" bash ./setup.sh)
    [[ -z "$current" ]] || sudo ln -sfhn "$current" "$FRAMEWORK/Current"
    sudo chown -R runner:staff "$TOOLS" "$FRAMEWORK/3.13"
fi

# Without it codesign fails with "unable to build chain to self-signed root". GitHub's Macs ship it.
if ! security find-certificate -a -Z /Library/Keychains/System.keychain | grep -qi "$APPLE_CA_SHA"; then
    step "Installing Apple's Developer ID certificate authority"
    sudo security add-certificates -k /Library/Keychains/System.keychain "$work/apple-ca.cer"
fi

step "Installing the runner"
if ! sudo test -e "$RUNNER_HOME/actions-runner/config.sh"; then
    as_runner 'mkdir -p actions-runner work .npm-global Library/LaunchAgents Library/Logs'
    as_runner 'tar xz -C actions-runner' <"$work/runner.tar.gz"
fi
as_runner "printf '%s\n' NPM_CONFIG_PREFIX=$RUNNER_HOME/.npm-global AGENT_TOOLSDIRECTORY=$TOOLS LANG=en_US.UTF-8 > actions-runner/.env"

if ! sudo test -e "$RUNNER_HOME/actions-runner/.runner"; then
    step "Registering with GitHub"
    # Through stdin, so the one-hour token never appears in the process list.
    gh api -X POST "repos/$REPO/actions/runners/registration-token" --jq .token |
        as_runner "read -r ACTIONS_RUNNER_INPUT_TOKEN && export ACTIONS_RUNNER_INPUT_TOKEN && cd actions-runner &&
            export PATH=$RUNNER_HOME/.npm-global/bin:$RUNNER_HOME/actions-runner/externals/node24/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin &&
            ./config.sh --unattended --replace --url https://github.com/$REPO --name $LABEL --labels $LABEL --work $RUNNER_HOME/work"
fi
if ! sudo test -e "$RUNNER_HOME/actions-runner/.service"; then
    as_runner 'cd actions-runner && ./svc.sh install'
fi

step "Done"
echo "Log in to the CI runner account once (Apple menu > Lock Screen > Switch User), then switch back."
echo "The runner starts with that login."
