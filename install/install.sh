#!/usr/bin/env bash
# JARVIS v2 installer (SPEC Section 11). Run as the jarvis user from the repo folder:
#   bash install/install.sh
# It uses sudo for /opt/jarvis, /etc/jarvis.env and systemd. Re-running is safe: existing secrets are kept.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX=/opt/jarvis
ENV_FILE=/etc/jarvis.env
JHOME="${HOME}"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf 'install: %s\n' "$*" >&2; exit 1; }

[ "$(id -un)" = "jarvis" ] || die "run this as the jarvis user (sudo -iu jarvis)"
command -v node >/dev/null || die "node 22 is missing (Section 11 step 2)"
command -v tmux >/dev/null || die "tmux is missing (sudo apt install -y tmux)"
command -v jq >/dev/null || die "jq is missing (sudo apt install -y jq)"
command -v rsync >/dev/null || die "rsync is missing (sudo apt install -y rsync)"
command -v claude >/dev/null || die "Claude Code is missing (curl -fsSL https://claude.ai/install.sh | bash, then claude /login)"
[ -z "${ANTHROPIC_API_KEY:-}" ] || die "ANTHROPIC_API_KEY is set. Remove it everywhere first (Section 10.5)."

say "1/7 Building server, channel and web app"
cd "$REPO"
if [ "${INSTALL_SKIP_BUILD:-}" != "1" ]; then   # set INSTALL_SKIP_BUILD=1 if you already ran npm ci && npm run build
  npm ci
  npm run build
fi
sudo mkdir -p "$PREFIX"
sudo rsync -a --delete --exclude .git --exclude test-results --exclude playwright-report "$REPO/" "$PREFIX/"
sudo chown -R jarvis:jarvis "$PREFIX"
chmod +x "$PREFIX/bin/check-zero-cost.sh" "$PREFIX/install/check-zero-cost.sh"

say "2/7 Settings and secrets"
existing() { sudo test -f "$ENV_FILE" && sudo grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | sed "s/^'\(.*\)'$/\1/" || true; }
rand_hex() { node -e "console.log(require('crypto').randomBytes($1).toString('hex'))"; }

PASS_HASH="$(existing JARVIS_PASSPHRASE_HASH)"
if [ -z "$PASS_HASH" ] || [ -n "${JARVIS_PASSPHRASE:-}" ]; then
  if [ -z "${JARVIS_PASSPHRASE:-}" ]; then
    read -rsp "Choose a JARVIS passphrase (you type it on your phone to log in): " JARVIS_PASSPHRASE; echo
  fi
  [ ${#JARVIS_PASSPHRASE} -ge 8 ] || die "use at least 8 characters"
  PASS_HASH="$(cd "$PREFIX/server" && JP="$JARVIS_PASSPHRASE" node -e "console.log(require('bcryptjs').hashSync(process.env.JP, 12))")"
fi
GITHUB_TOKEN="${GITHUB_TOKEN:-$(existing GITHUB_TOKEN)}"
if [ -z "$GITHUB_TOKEN" ]; then
  echo "Create a fine-grained GitHub token for only your JARVIS repos, with Contents and Pull requests set to read and write."
  read -rsp "GitHub token: " GITHUB_TOKEN; echo
fi
PLAN="${JARVIS_PLAN:-$(existing JARVIS_PLAN)}"
while [[ ! "$PLAN" =~ ^(pro|max5x|max20x)$ ]]; do read -rp "Your Claude plan (pro / max5x / max20x): " PLAN; done
AUTO="${AUTO_CONFIRM_DEV_CHANNEL:-$(existing AUTO_CONFIRM_DEV_CHANNEL)}"
while [[ ! "$AUTO" =~ ^(true|false)$ ]]; do
  read -rp "Auto-confirm the dev-channel warning when sessions start? (y/n): " a
  case "$a" in y|Y|yes) AUTO=true;; n|N|no) AUTO=false;; esac
done
SESSION_SECRET="$(existing SESSION_SECRET)"; [ -n "$SESSION_SECRET" ] || SESSION_SECRET="$(rand_hex 32)"
HUB_TOKEN="$(existing JARVIS_HUB_TOKEN)"; [ -n "$HUB_TOKEN" ] || HUB_TOKEN="$(rand_hex 32)"
NTFY_TOPIC="$(existing NTFY_TOPIC)"; [ -n "$NTFY_TOPIC" ] || NTFY_TOPIC="jarvis-$(rand_hex 16)"
TS_NAME=""
if command -v tailscale >/dev/null; then
  TS_NAME="$( (tailscale status --json 2>/dev/null || echo '{}') | jq -r '.Self.DNSName // empty' | sed 's/\.$//')"
fi
PUBLIC_URL="${JARVIS_PUBLIC_URL:-$(existing JARVIS_PUBLIC_URL)}"
[ -n "$PUBLIC_URL" ] || PUBLIC_URL="https://${TS_NAME:-jarvis.example.ts.net}"
USER_NAME="${USER_NAME:-$(existing USER_NAME)}"; [ -n "$USER_NAME" ] || read -rp "Your first name (JARVIS uses it): " USER_NAME

TMP="$(mktemp)"
cat > "$TMP" <<ENV
PORT=8080
HOST=127.0.0.1
DATABASE_PATH=$JHOME/jarvis-data/jarvis.db
BACKUP_DIR=$JHOME/jarvis-backups
PROJECTS_DIR=$JHOME/projects
BRAIN_DIR=$JHOME/jarvis/brain
BRAIN_TEMPLATE_DIR=$PREFIX/install/brain
WEB_DIST=$PREFIX/web/dist
JARVIS_PUBLIC_URL=$PUBLIC_URL
JARVIS_PLAN=$PLAN
AUTO_CONFIRM_DEV_CHANNEL=$AUTO
USER_NAME=$USER_NAME
TASK_MAX_MINUTES=40
# Single quotes: the bcrypt hash contains \$ signs (safe for systemd and for shells that source this file).
JARVIS_PASSPHRASE_HASH='$PASS_HASH'
SESSION_SECRET=$SESSION_SECRET
JARVIS_HUB_TOKEN=$HUB_TOKEN
GITHUB_TOKEN=$GITHUB_TOKEN
NTFY_TOPIC=$NTFY_TOPIC
ENV
sudo install -m 600 -o jarvis -g jarvis "$TMP" "$ENV_FILE"
rm -f "$TMP"
mkdir -p "$JHOME/jarvis-data" "$JHOME/jarvis-backups" "$JHOME/projects"

# Workers push their jarvis/* branches over HTTPS with the same token.
git config --global credential.helper store
umask 077; printf 'https://x-access-token:%s@github.com\n' "$GITHUB_TOKEN" > "$JHOME/.git-credentials"; umask 022
git config --global user.name >/dev/null || git config --global user.name "JARVIS"
git config --global user.email >/dev/null || git config --global user.email "jarvis@localhost"

say "3/7 Registering the JARVIS channel with Claude Code"
# Role, session name and hub token reach the channel through the tmux session's environment.
claude mcp remove --scope user jarvis >/dev/null 2>&1 || true
claude mcp add --scope user jarvis -- node "$PREFIX/channel/dist/index.js"

say "4/7 Usage meter (statusLine)"
mkdir -p "$JHOME/.claude"
SETTINGS="$JHOME/.claude/settings.json"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
jq --arg cmd "node $PREFIX/bin/statusline.js" '.statusLine = {type: "command", command: $cmd}' "$SETTINGS" > "$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS"

say "5/7 Brain folder"
mkdir -p "$JHOME/jarvis/brain/.claude"
sed "s/{{USER_NAME}}/$USER_NAME/; s/{{RECENT_CONTEXT}}/- Nothing yet./" "$PREFIX/install/brain/CLAUDE.md" > "$JHOME/jarvis/brain/CLAUDE.md"
cp "$PREFIX/install/brain/settings.json" "$JHOME/jarvis/brain/.claude/settings.json"

say "6/7 Service"
sudo cp "$PREFIX/install/jarvis.service" /etc/systemd/system/jarvis.service
sudo systemctl daemon-reload
sudo systemctl enable jarvis >/dev/null
sudo systemctl restart jarvis
sleep 3
systemctl --no-pager --lines=5 status jarvis || true
curl -fsS http://127.0.0.1:8080/healthz && echo

say "7/7 Zero-cost check"
"$PREFIX/bin/check-zero-cost.sh"

say "Done."
echo "Open $PUBLIC_URL on a device in your tailnet."
echo "Subscribe to this ntfy topic on your phone: $NTFY_TOPIC"
