#!/bin/bash
# JARVIS for Windows, the Linux half. Runs as the jarvis user inside JARVIS's WSL distro; the Windows
# half (windows/install-windows.ps1) runs it, then starts JARVIS as a Windows background task.
# Re-running is safe: your passphrase, tokens and other secrets are kept.
#
#   ~/.jarvis/app  the program     ~/.jarvis/jarvis.env  settings and secrets (chmod 600)
#   ~/.jarvis/node Node 22         ~/.jarvis/data, ~/.jarvis/backups
#   ~/JARVIS/projects, ~/JARVIS/brain                     ~/.jarvis/logs
#
# Answers can come from the environment (CI): JARVIS_PASSPHRASE GITHUB_TOKEN JARVIS_PLAN
# AUTO_CONFIRM_DEV_CHANNEL USER_NAME JARVIS_PUBLIC_URL; JARVIS_NONINTERACTIVE=1 never prompts.
set -euo pipefail

SRC="${JARVIS_SRC:-$(cd "$(dirname "$0")/.." && pwd)}"
JHOME="${JARVIS_HOME:-$HOME/.jarvis}"
APP="$JHOME/app"
ENV_FILE="$JHOME/jarvis.env"
WORK="${JARVIS_WORK_DIR:-$HOME/JARVIS}"
PORT=8080
NONINT="${JARVIS_NONINTERACTIVE:-}"
STEPS=8

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die() { printf '\n\033[31mJARVIS setup stopped: %s\033[0m\n' "$*" >&2; exit 1; }
ask() {
  [ -z "$NONINT" ] || die "$1 is needed (set it in the environment when JARVIS_NONINTERACTIVE=1)"
  if [ "${3:-}" = silent ]; then read -rsp "$2" "$1"; echo; else read -rp "$2" "$1"; fi
}

[ "$(uname -s)" = "Linux" ] || die "this is the Linux half of the Windows installer"
[ "$(id -u)" != "0" ] || [ -n "${JARVIS_ALLOW_ROOT:-}" ] || die "run this as the jarvis user, not root"
[ -z "${ANTHROPIC_API_KEY:-}" ] || die "ANTHROPIC_API_KEY is set. Remove it first: Claude Code would bill the API instead of your plan."
for t in tmux jq git curl rsync xz; do command -v "$t" >/dev/null || die "$t is missing (windows/setup-root.sh installs it)"; done
mkdir -p "$JHOME/logs" && chmod 700 "$JHOME"

say "1/$STEPS Node 22 and Claude Code"
case "$(uname -m)" in x86_64) NARCH=x64;; aarch64) NARCH=arm64;; *) die "unsupported CPU $(uname -m)";; esac
NODE="$JHOME/node/bin/node"
if [ ! -x "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" != 22 ]; then
  BASE=https://nodejs.org/dist/latest-v22.x
  TMPD="$(mktemp -d)"
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$TMPD/SHASUMS256.txt"
  F="$(grep -oE "node-v22\.[0-9.]+-linux-$NARCH\.tar\.xz" "$TMPD/SHASUMS256.txt" | head -1)"
  [ -n "$F" ] || die "couldn't find Node 22 for linux-$NARCH"
  curl -fsSL "$BASE/$F" -o "$TMPD/$F"
  (cd "$TMPD" && grep " $F\$" SHASUMS256.txt | sha256sum -c - >/dev/null) || die "Node download failed its checksum"
  rm -rf "$JHOME/node" && mkdir -p "$JHOME/node"
  tar -xJf "$TMPD/$F" -C "$JHOME/node" --strip-components=1
  rm -rf "$TMPD"
fi
export PATH="$JHOME/node/bin:$HOME/.local/bin:$PATH"
if ! command -v claude >/dev/null; then
  [ -z "${JARVIS_SKIP_CLAUDE_INSTALL:-}" ] || die "Claude Code is missing"
  note "Installing Claude Code (Anthropic's official installer)."
  curl -fsSL https://claude.ai/install.sh | bash
fi
CLAUDE="$(command -v claude || true)"
[ -n "$CLAUDE" ] || die "Claude Code didn't install"
note "node $("$NODE" -v), $(tmux -V), $("$CLAUDE" --version 2>/dev/null | head -1)"

say "2/$STEPS Claude sign-in"
signed_in() { [ -f "$HOME/.claude/.credentials.json" ] || { [ -f "$HOME/.claude.json" ] && jq -e '.oauthAccount.accountUuid // .oauthAccount.emailAddress' "$HOME/.claude.json" >/dev/null 2>&1; }; }
if signed_in; then
  note "Claude Code is signed in."
elif [ -n "$NONINT" ]; then
  note "Not signed in. Skipping (non-interactive). JARVIS's brain won't start until you sign in."
else
  note "Claude Code isn't signed in yet. It will open now:"
  note "  1. Pick a look, then sign in with your Claude account (Max). If no browser opens, copy the link it shows."
  note "  2. When you see the Claude prompt, type /exit to come back here."
  read -rp "  Press Enter to open Claude Code. " _
  (cd "$HOME" && "$CLAUDE") || true
  signed_in || die "Claude Code still isn't signed in. Run JARVIS setup again after signing in."
fi

say "3/$STEPS Copying and building JARVIS (a few minutes the first time)"
if [ "$SRC" != "$APP" ]; then
  mkdir -p "$APP"
  rsync -a --delete --exclude .git --exclude node_modules --exclude test-results --exclude playwright-report \
    --exclude data "$SRC/" "$APP/"
fi
cd "$APP"
npm ci --no-audit --no-fund --loglevel=error
npm run build --silent >/dev/null
chmod +x "$APP/bin/check-zero-cost.sh" "$APP/install/check-zero-cost.sh" "$APP/windows/"*.sh

say "4/$STEPS Settings and secrets"
existing() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | sed "s/^'\(.*\)'$/\1/" || true; }
rand_hex() { "$NODE" -e "console.log(require('crypto').randomBytes($1).toString('hex'))"; }
PASS_HASH="$(existing JARVIS_PASSPHRASE_HASH)"
if [ -z "$PASS_HASH" ] || [ -n "${JARVIS_PASSPHRASE:-}" ]; then
  JARVIS_PASSPHRASE="${JARVIS_PASSPHRASE:-}"
  while [ ${#JARVIS_PASSPHRASE} -lt 8 ]; do
    ask JARVIS_PASSPHRASE "Choose a JARVIS passphrase, at least 8 characters (you type it to log in): " silent
  done
  PASS_HASH="$(cd "$APP/server" && JP="$JARVIS_PASSPHRASE" "$NODE" -e "console.log(require('bcryptjs').hashSync(process.env.JP, 12))")"
fi
GITHUB_TOKEN="${GITHUB_TOKEN:-$(existing GITHUB_TOKEN)}"
if [ -z "$GITHUB_TOKEN" ]; then
  note "JARVIS needs a GitHub token to clone your projects and open pull requests."
  note "Make one at https://github.com/settings/personal-access-tokens/new (fine-grained, free):"
  note "pick only your JARVIS repos, and set Contents and Pull requests to Read and write."
  ask GITHUB_TOKEN "Paste the GitHub token (right-click pastes): " silent
fi
PLAN="${JARVIS_PLAN:-$(existing JARVIS_PLAN)}"
while ! printf '%s' "$PLAN" | grep -qE '^(pro|max5x|max20x)$'; do ask PLAN "Your Claude plan (pro / max5x / max20x): "; done
AUTO="${AUTO_CONFIRM_DEV_CHANNEL:-$(existing AUTO_CONFIRM_DEV_CHANNEL)}"
while ! printf '%s' "$AUTO" | grep -qE '^(true|false)$'; do
  ask a "Auto-confirm the dev-channel warning when sessions start? (y/n): "
  case "$a" in y|Y|yes) AUTO=true;; n|N|no) AUTO=false;; esac
done
USER_NAME="${USER_NAME:-$(existing USER_NAME)}"
[ -n "$USER_NAME" ] || ask USER_NAME "Your first name (JARVIS uses it): "
SESSION_SECRET="$(existing SESSION_SECRET)"; [ -n "$SESSION_SECRET" ] || SESSION_SECRET="$(rand_hex 32)"
HUB_TOKEN="$(existing JARVIS_HUB_TOKEN)"; [ -n "$HUB_TOKEN" ] || HUB_TOKEN="$(rand_hex 32)"
NTFY_TOPIC="$(existing NTFY_TOPIC)"; [ -n "$NTFY_TOPIC" ] || NTFY_TOPIC="jarvis-$(rand_hex 16)"
NTFY_URL="${NTFY_URL:-$(existing NTFY_URL)}"; NTFY_URL="${NTFY_URL:-https://ntfy.sh}"
PUBLIC_URL="${JARVIS_PUBLIC_URL:-$(existing JARVIS_PUBLIC_URL)}"; PUBLIC_URL="${PUBLIC_URL:-http://localhost:$PORT}"

mkdir -p "$JHOME/data" "$JHOME/backups" "$WORK/projects" "$WORK/brain/.claude"
TMP="$(mktemp)"
cat > "$TMP" <<ENV
PORT=$PORT
HOST=127.0.0.1
DATABASE_PATH=$JHOME/data/jarvis.db
BACKUP_DIR=$JHOME/backups
PROJECTS_DIR=$WORK/projects
BRAIN_DIR=$WORK/brain
BRAIN_TEMPLATE_DIR=$APP/install/brain
WEB_DIST=$APP/web/dist
GIT_CREDENTIAL_FILE=$JHOME/git-credentials
JARVIS_NODE=$NODE
JARVIS_PUBLIC_URL=$PUBLIC_URL
JARVIS_PLAN=$PLAN
AUTO_CONFIRM_DEV_CHANNEL=$AUTO
USER_NAME=$USER_NAME
TASK_MAX_MINUTES=40
NTFY_URL=$NTFY_URL
# Single quotes: the bcrypt hash contains \$ signs.
JARVIS_PASSPHRASE_HASH='$PASS_HASH'
SESSION_SECRET=$SESSION_SECRET
JARVIS_HUB_TOKEN=$HUB_TOKEN
GITHUB_TOKEN=$GITHUB_TOKEN
NTFY_TOPIC=$NTFY_TOPIC
ENV
install -m 600 "$TMP" "$ENV_FILE"
rm -f "$TMP"

say "5/$STEPS Git"
(umask 077; printf 'https://x-access-token:%s@github.com\n' "$GITHUB_TOKEN" > "$JHOME/git-credentials")
git config --global user.name >/dev/null || git config --global user.name "$USER_NAME"
git config --global user.email >/dev/null || git config --global user.email "jarvis@localhost"

say "6/$STEPS Registering the JARVIS channel and usage meter with Claude Code"
"$CLAUDE" mcp remove --scope user jarvis >/dev/null 2>&1 || true
"$CLAUDE" mcp add --scope user jarvis -- "$NODE" "$APP/channel/dist/index.js" >/dev/null
mkdir -p "$HOME/.claude"
SETTINGS="$HOME/.claude/settings.json"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
jq --arg cmd "$NODE $APP/bin/statusline.js" '.statusLine = {type: "command", command: $cmd}' "$SETTINGS" > "$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS"

say "7/$STEPS Brain folder"
sed "s/{{USER_NAME}}/$USER_NAME/; s/{{RECENT_CONTEXT}}/- Nothing yet./" "$APP/install/brain/CLAUDE.md" > "$WORK/brain/CLAUDE.md"
cp "$APP/install/brain/settings.json" "$WORK/brain/.claude/settings.json"

say "8/$STEPS Zero-cost check"
"$APP/bin/check-zero-cost.sh" || die "the zero-cost check failed (see above)"
cp "$SRC/VERSION" "$JHOME/installed-version" 2>/dev/null || date +%s > "$JHOME/installed-version"
note "The Linux side is ready."
