#!/bin/bash
# Stops JARVIS and removes it from this Mac. Your project clones in ~/JARVIS are kept.
set -u
U="$(id -u)"
for l in com.jarvis.server com.jarvis.awake; do
  launchctl bootout "gui/$U/$l" 2>/dev/null
  rm -f "$HOME/Library/LaunchAgents/$l.plist"
done
tmux ls -F '#S' 2>/dev/null | grep -E '^(jarvis-brain|jw-|att-)' | while read -r s; do tmux kill-session -t "$s"; done
command -v claude >/dev/null && claude mcp remove --scope user jarvis >/dev/null 2>&1
S="$HOME/.claude/settings.json"
if [ -f "$S" ] && command -v jq >/dev/null && jq -e '.statusLine.command | test("jarvis/app/bin/statusline.js")' "$S" >/dev/null 2>&1; then
  jq 'del(.statusLine)' "$S" > "$S.tmp" && mv "$S.tmp" "$S"
fi
rm -rf "$HOME/.jarvis"
echo "JARVIS is removed. Your projects in ~/JARVIS are still there; delete that folder if you don't need it."
echo "You can drag the JARVIS app to the Trash."
