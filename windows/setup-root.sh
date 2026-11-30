#!/bin/bash
# Runs as root inside JARVIS's own WSL distro (Windows install). Installs the Linux tools JARVIS needs
# and creates the jarvis user (Section 11 uses a jarvis user too). Safe to re-run.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends tmux jq git curl rsync ca-certificates xz-utils procps less >/dev/null
id jarvis >/dev/null 2>&1 || useradd -m -s /bin/bash jarvis
# Log straight in as jarvis; leave Windows interop on (it opens your browser for the Claude sign-in).
cat > /etc/wsl.conf <<'CONF'
[user]
default=jarvis

[boot]
systemd=false

[interop]
enabled=true
appendWindowsPath=false
CONF
echo "root setup done: $(tmux -V), $(git --version)"
