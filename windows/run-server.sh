#!/bin/bash
# The Windows background task runs this inside JARVIS's WSL distro (through windows/jarvis-task.ps1).
# Like jarvis.service: load settings, refuse to start if the zero-cost check fails, restart Node if it
# exits. tmux sessions (brain, jw-*) live in their own tmux server and survive a Node restart.
set -u
JHOME="${JARVIS_HOME:-$HOME/.jarvis}"
APP="$JHOME/app"
LOG="$JHOME/logs/server.log"
mkdir -p "$JHOME/logs"
while true; do
  set -a
  # shellcheck disable=SC1091
  . "$JHOME/jarvis.env"
  set +a
  export PATH="$JHOME/node/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
  export JARVIS_PORT="${PORT:-8080}"
  cd "$APP" || exit 1
  if "$APP/bin/check-zero-cost.sh" >>"$LOG" 2>&1; then
    "${JARVIS_NODE:-node}" server/dist/index.js >>"$LOG" 2>&1
    echo "$(date -Is) JARVIS exited with $?; restarting in 5 s" >>"$LOG"
    sleep 5
  else
    echo "$(date -Is) JARVIS won't start until the zero-cost check passes (see above)." >>"$LOG"
    sleep 60
  fi
  # Keep the log from growing without limit.
  [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -lt 20000000 ] || mv -f "$LOG" "$LOG.1"
done
