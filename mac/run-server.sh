#!/bin/bash
# launchd runs this (com.jarvis.server). The Mac's version of jarvis.service:
# load the settings, refuse to start if the zero-cost check fails, then run the server.
set -u
JHOME="${JARVIS_HOME:-$HOME/.jarvis}"
APP="$JHOME/app"
set -a
# shellcheck disable=SC1091
. "$JHOME/jarvis.env"
set +a
NODE="${JARVIS_NODE:-node}"
# launchd starts with a bare PATH. Claude Code, tmux, git and node live in these.
export PATH="$(dirname "$NODE"):$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export JARVIS_PORT="${PORT:-8080}"
cd "$APP" || exit 1
if ! "$APP/bin/check-zero-cost.sh"; then
  echo "JARVIS won't start until the zero-cost check passes (see above)." >&2
  sleep 60   # launchd restarts us; don't spin
  exit 1
fi
exec "$NODE" server/dist/index.js
