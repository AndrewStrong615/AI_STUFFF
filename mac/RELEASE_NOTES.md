**JARVIS for Mac and Windows.** Mac: download **JARVIS.dmg** (or JARVIS-mac.zip, the same app); Apple Silicon or Intel, macOS 12 or newer. Windows: download **JARVIS-windows.zip**; Windows 10 (2004 or newer) or Windows 11.

### Install on a Mac

1. Open `JARVIS.dmg` and drag **JARVIS** into **Applications**.
2. Open JARVIS from Applications. macOS will say it can't verify the app, because it isn't signed with a paid Apple developer account. Click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to JARVIS. Confirm with your password. You only do this once.
4. A Terminal window opens and sets JARVIS up (about 5 minutes). It installs free tools it needs (Homebrew, Node 22, tmux, Claude Code), asks you to sign in to Claude if you haven't, and asks for a passphrase, a GitHub token, your plan, and your first name.
5. When it's done, JARVIS opens in your browser. After that, open the JARVIS app any time to get to it.

### Install on Windows

1. Download `JARVIS-windows.zip`, right-click it, choose **Extract All**, and open the extracted **JARVIS Setup** folder.
2. Double-click **Set up JARVIS**. If Windows shows "Windows protected your PC", click **More info**, then **Run anyway** (the file isn't signed with a paid certificate).
3. If WSL (Windows' free built-in Linux) isn't on yet, setup asks to turn it on. Allow it, restart the PC, and double-click **Set up JARVIS** again.
4. Setup downloads a private Ubuntu just for JARVIS, installs Node 22, tmux and Claude Code inside it, has you sign in to Claude, and asks for a passphrase, a GitHub token, your plan and your first name (about 10 minutes).
5. JARVIS opens in your browser. After that, open **JARVIS** from the Start menu or the desktop.

### Good to know

- JARVIS only works while the computer is on, awake and logged in. It stops it from going to sleep by itself (the screen can still turn off). After a restart, log in and JARVIS starts again on its own.
- To use it from your phone, install Tailscale (free) on the computer and the phone, then run setup again (Mac: open the JARVIS app) so it picks up the HTTPS address.
- It costs nothing extra: it runs on your Claude plan, and setup stops if an `ANTHROPIC_API_KEY` is set anywhere.
- Mac logs: `~/Library/Logs/JARVIS`. Remove: `bash ~/.jarvis/app/mac/uninstall-mac.sh`, then drag the app to the Trash.
- Windows logs: `wsl -d JARVIS -- tail ~/.jarvis/logs/server.log`. Remove: run `%LOCALAPPDATA%\JARVIS\bin\uninstall-windows.ps1` in PowerShell (this deletes JARVIS's Ubuntu, including unpushed work in its projects).

Mac without the Gatekeeper step, in Terminal:
`git clone https://github.com/AndrewStrong615/AI_STUFFF.git ~/jarvis-src && bash ~/jarvis-src/mac/install-mac.sh`
