**JARVIS for Mac.** Download **JARVIS.dmg** below (or JARVIS-mac.zip; it's the same app). Works on Apple Silicon and Intel Macs, macOS 12 or newer.

### Install

1. Open `JARVIS.dmg` and drag **JARVIS** into **Applications**.
2. Open JARVIS from Applications. macOS will say it can't verify the app, because it isn't signed with a paid Apple developer account. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to JARVIS. Confirm with your password. You only do this once.
4. A Terminal window opens and sets JARVIS up (about 5 minutes). It installs free tools it needs (Homebrew, Node 22, tmux, Claude Code), asks you to sign in to Claude if you haven't, and asks for a passphrase, a GitHub token, your plan, and your first name.
5. When it's done, JARVIS opens in your browser. After that, open the JARVIS app any time to get to it.

### Good to know

- JARVIS only works while this Mac is on, awake and logged in. It stops the Mac from going to sleep by itself (the screen can still turn off). After a restart, log in and JARVIS starts again on its own.
- To use it from your phone, install Tailscale (free) on the Mac and the phone, then open the JARVIS app again so it picks up the HTTPS address.
- It costs nothing extra: it runs on your Claude plan, and setup stops if an `ANTHROPIC_API_KEY` is set anywhere.
- Logs: `~/Library/Logs/JARVIS`. To remove JARVIS: `bash ~/.jarvis/app/mac/uninstall-mac.sh`, then drag the app to the Trash.

No-Gatekeeper alternative, in Terminal:
`git clone https://github.com/AndrewStrong615/AI_STUFFF.git ~/jarvis-src && bash ~/jarvis-src/mac/install-mac.sh`
