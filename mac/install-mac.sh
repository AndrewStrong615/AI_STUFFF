#!/bin/bash
# JARVIS for macOS. Installs JARVIS on this Mac and starts it, as you (no separate jarvis user).
#
# The JARVIS app runs this on first launch, in Terminal. You can also run it by hand:
#   bash mac/install-mac.sh
# Re-running is safe: your passphrase, tokens and other secrets are kept.
#
# Where things go:
#   ~/.jarvis/app           the program            ~/.jarvis/jarvis.env    settings and secrets (chmod 600)
#   ~/.jarvis/data          the database           ~/.jarvis/backups       nightly database backups
#   ~/JARVIS/projects       your project clones    ~/JARVIS/brain          the brain's folder
#   ~/Library/LaunchAgents/com.jarvis.server.plist and com.jarvis.awake.plist
#   ~/Library/Logs/JARVIS   logs
#
# Answers can come from the environment instead of prompts (used by CI):
#   JARVIS_PASSPHRASE GITHUB_TOKEN JARVIS_PLAN AUTO_CONFIRM_DEV_CHANNEL USER_NAME JARVIS_PUBLIC_URL
#   JARVIS_NONINTERACTIVE=1  never prompt; skip the Claude sign-in step
#   JARVIS_NO_OPEN=1         don't open the browser at the end
#   JARVIS_SKIP_CLAUDE_INSTALL=1, JARVIS_HOME, JARVIS_WORK_DIR, JARVIS_LAUNCH_AGENTS, NTFY_URL
# Written for the Mac's own /bin/bash (3.2).
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
JHOME="${JARVIS_HOME:-$HOME/.jarvis}"
APP="$JHOME/app"
ENV_FILE="$JHOME/jarvis.env"
WORK="${JARVIS_WORK_DIR:-$HOME/JARVIS}"
LOGS="$HOME/Library/Logs/JARVIS"
AGENTS="${JARVIS_LAUNCH_AGENTS:-$HOME/Library/LaunchAgents}"
PORT=8080
NONINT="${JARVIS_NONINTERACTIVE:-}"
STEPS=9

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die() { printf '\n\033[31mJARVIS setup stopped: %s\033[0m\n' "$*" >&2; exit 1; }
ask() { # ask VAR "question" [silent]
  [ -z "$NONINT" ] || die "$1 is needed (set it in the environment when JARVIS_NONINTERACTIVE=1)"
  if [ "${3:-}" = silent ]; then read -rsp "$2" "$1"; echo; else read -rp "$2" "$1"; fi
}

[ "$(uname -s)" = "Darwin" ] || die "this installer is for macOS. On Linux use install/install.sh."
[ "$(id -u)" != "0" ] || die "run this as yourself, not with sudo"
[ -z "${ANTHROPIC_API_KEY:-}" ] || die "ANTHROPIC_API_KEY is set. Remove it from your shell profile first: Claude Code would bill the API instead of your plan."
mkdir -p "$JHOME" "$LOGS"
chmod 700 "$JHOME"

say "1/$STEPS Tools: Homebrew, Node 22, tmux, jq, git and Claude Code"
BREW=""
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && BREW="$b" && break; done
if [ -z "$BREW" ]; then
  [ -z "$NONINT" ] || die "Homebrew is missing"
  note "Installing Homebrew (free). It asks for your Mac password, and may install Apple's command line tools."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && BREW="$b" && break; done
  [ -n "$BREW" ] || die "Homebrew didn't install"
fi
eval "$("$BREW" shellenv)"
node_major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
NODE=""
if command -v node >/dev/null && [ "$(node_major node)" -ge 22 ]; then NODE="$(command -v node)"; fi
if [ -z "$NODE" ]; then
  [ -x "$(brew --prefix)/opt/node@22/bin/node" ] || brew install node@22
  NODE="$(brew --prefix)/opt/node@22/bin/node"
fi
NODE_DIR="$(dirname "$NODE")"
export PATH="$NODE_DIR:$HOME/.local/bin:$PATH"
for t in tmux jq; do command -v "$t" >/dev/null || brew install "$t"; done
if ! xcode-select -p >/dev/null 2>&1 && ! command -v git >/dev/null; then brew install git; fi
if ! command -v claude >/dev/null; then
  [ -z "${JARVIS_SKIP_CLAUDE_INSTALL:-}" ] || die "Claude Code is missing"
  note "Installing Claude Code (Anthropic's official installer)."
  curl -fsSL https://claude.ai/install.sh | bash
fi
CLAUDE="$(command -v claude || true)"
[ -n "$CLAUDE" ] || die "Claude Code didn't install. See https://code.claude.com/docs/en/setup"
note "node $("$NODE" -v), $(tmux -V), $("$CLAUDE" --version 2>/dev/null | head -1)"

say "2/$STEPS Claude sign-in"
signed_in() { [ -f "$HOME/.claude.json" ] && jq -e '.oauthAccount.emailAddress // .oauthAccount.accountUuid' "$HOME/.claude.json" >/dev/null 2>&1; }
if signed_in; then
  note "Claude Code is signed in as $(jq -r '.oauthAccount.emailAddress // "your account"' "$HOME/.claude.json")."
elif [ -n "$NONINT" ]; then
  note "Not signed in. Skipping (non-interactive). JARVIS's brain won't start until you sign in."
else
  note "Claude Code isn't signed in yet. It will open now:"
  note "  1. Type /login and sign in with your Claude Max account in the browser."
  note "  2. When it says you're logged in, type /exit to come back here."
  read -rp "  Press Return to open Claude Code. " _
  (cd "$HOME" && "$CLAUDE") || true
  signed_in || die "Claude Code still isn't signed in. Run the JARVIS app again after signing in."
fi

say "3/$STEPS Copying and building JARVIS (a few minutes the first time)"
if [ "$SRC" != "$APP" ]; then
  mkdir -p "$APP"
  rsync -a --delete --exclude .git --exclude node_modules --exclude test-results --exclude playwright-report \
    --exclude data "$SRC/" "$APP/"
fi
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
cd "$APP"
npm ci --no-audit --no-fund --loglevel=error
npm run build --silent >/dev/null
chmod +x "$APP/bin/check-zero-cost.sh" "$APP/install/check-zero-cost.sh" "$APP/mac/run-server.sh"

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
  [ -n "$NONINT" ] || open "https://github.com/settings/personal-access-tokens/new" 2>/dev/null || true
  ask GITHUB_TOKEN "Paste the GitHub token: " silent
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

# Tailscale is optional: with it, your phone can reach JARVIS over HTTPS. Without it, JARVIS is
# only on this Mac at http://localhost:8080.
TS=""
for t in tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale; do
  if command -v "$t" >/dev/null 2>&1 || [ -x "$t" ]; then TS="$t"; break; fi
done
TS_NAME=""
if [ -n "$TS" ]; then
  TS_NAME="$( ("$TS" status --json 2>/dev/null || echo '{}') | jq -r '.Self.DNSName // empty' | sed 's/\.$//')"
fi
PUBLIC_URL="${JARVIS_PUBLIC_URL:-}"
if [ -z "$PUBLIC_URL" ]; then
  if [ -n "$TS_NAME" ]; then PUBLIC_URL="https://$TS_NAME"; else PUBLIC_URL="$(existing JARVIS_PUBLIC_URL)"; fi
  case "$PUBLIC_URL" in "" | *example.ts.net*) PUBLIC_URL="http://localhost:$PORT";; esac
fi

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
# Workers push their jarvis/* branches over HTTPS with this token. The file is JARVIS's own and each
# clone is pointed at it, so your global git settings and Keychain stay as they are.
(umask 077; printf 'https://x-access-token:%s@github.com\n' "$GITHUB_TOKEN" > "$JHOME/git-credentials")
git config --global user.name >/dev/null || git config --global user.name "$USER_NAME"
git config --global user.email >/dev/null || git config --global user.email "jarvis@localhost"
for d in "$WORK/projects"/*/; do
  [ -d "$d.git" ] || continue
  git -C "$d" config --local --unset-all credential.helper 2>/dev/null || true
  git -C "$d" config --local --add credential.helper ''
  git -C "$d" config --local --add credential.helper "store --file=$JHOME/git-credentials"
done

say "6/$STEPS Registering the JARVIS channel with Claude Code"
"$CLAUDE" mcp remove --scope user jarvis >/dev/null 2>&1 || true
"$CLAUDE" mcp add --scope user jarvis -- "$NODE" "$APP/channel/dist/index.js" >/dev/null
note "Added the jarvis channel to your Claude Code settings."

say "7/$STEPS Usage meter (Claude Code status line)"
mkdir -p "$HOME/.claude"
SETTINGS="$HOME/.claude/settings.json"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
CMD="$NODE $APP/bin/statusline.js"
OLD="$(jq -r '.statusLine.command // empty' "$SETTINGS")"
if [ -n "$OLD" ] && [ "$OLD" != "$CMD" ]; then
  cp "$SETTINGS" "$SETTINGS.before-jarvis"
  note "You had your own status line. It's saved in $SETTINGS.before-jarvis."
fi
jq --arg cmd "$CMD" '.statusLine = {type: "command", command: $cmd}' "$SETTINGS" > "$SETTINGS.tmp" && mv "$SETTINGS.tmp" "$SETTINGS"
note "Claude Code now shows plan usage at the bottom, and JARVIS reads it from there."

say "8/$STEPS Brain folder"
sed "s/{{USER_NAME}}/$USER_NAME/; s/{{RECENT_CONTEXT}}/- Nothing yet./" "$APP/install/brain/CLAUDE.md" > "$WORK/brain/CLAUDE.md"
cp "$APP/install/brain/settings.json" "$WORK/brain/.claude/settings.json"

say "9/$STEPS Starting JARVIS and keeping this Mac awake"
mkdir -p "$AGENTS"
UID_NUM="$(id -u)"
write_plist() { # label src
  sed -e "s|@APP@|$APP|g" -e "s|@LOGS@|$LOGS|g" -e "s|@HOME@|$HOME|g" "$APP/mac/$1.plist" > "$AGENTS/$1.plist"
  plutil -lint "$AGENTS/$1.plist" >/dev/null
  launchctl bootout "gui/$UID_NUM/$1" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$1.plist"
}
write_plist com.jarvis.awake
write_plist com.jarvis.server
ok=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done
[ "$ok" = 1 ] || { tail -20 "$LOGS/server.log" >&2 || true; die "JARVIS didn't start. The log is in $LOGS/server.log"; }
note "JARVIS is running: $(curl -fsS "http://127.0.0.1:$PORT/healthz")"
if [ -n "$TS" ] && [ -n "$TS_NAME" ]; then
  "$TS" serve --bg "$PORT" >/dev/null 2>&1 && note "Tailscale is serving JARVIS at $PUBLIC_URL" ||
    note "Couldn't turn on tailscale serve. Run: tailscale serve --bg $PORT"
fi

echo
"$APP/bin/check-zero-cost.sh" || die "the zero-cost check failed (see above)"

cp "$SRC/VERSION" "$JHOME/installed-version" 2>/dev/null || date +%s > "$JHOME/installed-version"
say "Done. JARVIS is on at $PUBLIC_URL"
note "It only works while this Mac is on and awake. JARVIS keeps it from sleeping on its own,"
note "but if you shut down, restart or log out, it's off until you log in again (then it starts itself)."
note "On your phone: subscribe to this ntfy topic for updates: $NTFY_TOPIC"
[ -n "$TS_NAME" ] || note "To use JARVIS from your phone, install Tailscale on this Mac and your phone, then open the JARVIS app again."
[ -n "${JARVIS_NO_OPEN:-}" ] || open "$PUBLIC_URL"
