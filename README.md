# JARVIS v2

A voice and text assistant that runs on one always-on Linux box, drives real Claude Code sessions on your Claude plan,
and costs $0 on top of that plan. The full design is in [SPEC.md](SPEC.md). This README covers installing it, adding
projects, changing the Usage Guard, and attaching a laptop.

## Run it on your Mac (the easy way)

Download **JARVIS.dmg** from the [latest release](https://github.com/AndrewStrong615/AI_STUFFF/releases/latest),
drag JARVIS to Applications and open it. macOS says it can't verify the app (it isn't signed with a paid Apple
account): click Done, then System Settings → Privacy & Security → **Open Anyway**. A Terminal window sets everything
up (Homebrew, Node 22, tmux, Claude Code, the JARVIS service) and asks the few questions it needs. After that, opening
the app just opens JARVIS in your browser. Full notes: [mac/RELEASE_NOTES.md](mac/RELEASE_NOTES.md).

How the Mac install differs from the Linux box: it runs as you instead of a `jarvis` user, uses launchd agents
(`~/Library/LaunchAgents/com.jarvis.server.plist`, plus `com.jarvis.awake.plist` running `caffeinate`) instead of
systemd, keeps secrets in `~/.jarvis/jarvis.env` (chmod 600), projects and the brain in `~/JARVIS`, logs in
`~/Library/Logs/JARVIS`, and gives git its own credential file per clone so your global git settings are untouched.
**JARVIS only works while the Mac is on, awake and logged in.** Remove it with `bash ~/.jarvis/app/mac/uninstall-mac.sh`.

The live smoke test on a Mac: `cd ~/.jarvis/app && JARVIS_PASSPHRASE='…' npm run smoke -- https://github.com/<you>/jarvis-sandbox`.

## Run it on Windows

Download **JARVIS-windows.zip** from the same release, extract it, and double-click **Set up JARVIS** (SmartScreen:
More info → Run anyway). It turns on WSL if needed (one restart), creates a private Ubuntu named `JARVIS` from Canonical's
official WSL image, runs the Linux setup inside it as a `jarvis` user (`windows/install-wsl.sh`: Node 22, tmux, Claude
Code, `~/.jarvis`, `~/JARVIS`), registers a `JARVIS` scheduled task that runs at logon, keeps the PC awake while it runs
(`SetThreadExecutionState`) and restarts the server if it exits, and adds JARVIS shortcuts to the Start menu and desktop.
Windows reaches it at `http://localhost:8080` through WSL's localhost forwarding. **JARVIS only works while the PC is on
and you're logged in.**

## What's in the repo

| Folder | What it is |
|---|---|
| `server/` | Node 22 + Fastify: login, `/ws` for the browser, `/hub` for Claude Code sessions, the router, Usage Guard, supervisor |
| `channel/` | `jarvis-channel`, the MCP server every Claude Code session loads to talk to JARVIS |
| `web/` | React app: orb, captions, chat, projects drawer, usage chip |
| `bin/` | `statusline.js` (usage meter) and `check-zero-cost.sh` |
| `install/` | `install.sh`, `jarvis.service`, the brain's `CLAUDE.md` and settings |
| `scripts/smoke-live.ts` | The Phase 7 live smoke test |
| `test/` | Vitest unit and integration tests, Playwright e2e. All use fakes and zero Claude usage |
| `docs/VERIFY.md` | Every VERIFY item from the spec and what was found |

## Install on the box

Do Section 11 steps 1–3 of the spec first (create the box, base software, Claude Code login, Tailscale with
`sudo tailscale serve --bg 8080`). Then, as the `jarvis` user:

```bash
sudo apt install -y rsync          # if it isn't there yet
git clone https://github.com/AndrewStrong615/AI_STUFFF.git ~/jarvis-src
cd ~/jarvis-src
bash install/install.sh
```

The installer builds everything, copies it to `/opt/jarvis`, asks for a passphrase, a GitHub token, your plan and
whether to auto-confirm the dev-channel warning, writes `/etc/jarvis.env` (chmod 600), registers the channel with
`claude mcp add --scope user jarvis`, sets the statusLine usage meter, creates `~/jarvis/brain`, installs and starts
the `jarvis` service, and runs the zero-cost check. Re-running it keeps your existing secrets.

Then on your phone and laptop: install Tailscale, open `https://jarvis.<tailnet>.ts.net`, and subscribe to the ntfy
topic the installer printed.

**Live smoke test** (one small task, a little plan usage). Create an empty-ish repo called `jarvis-sandbox` first:

```bash
cd /opt/jarvis && JARVIS_PASSPHRASE='your passphrase' npm run smoke -- https://github.com/<you>/jarvis-sandbox
```

It prints `PASS` when the task finished and a PR exists.

**Update JARVIS:** `cd ~/jarvis-src && git pull && bash install/install.sh`.

## Add a project

Any of these work:

- Say or type: "Add a project called SAT Dive from github.com/me/sat-dive." The brain calls `add_project`.
- From the API: `POST /api/projects {"name": "SAT Dive", "repoUrl": "https://github.com/me/sat-dive", "aliases": ["sat"]}`.

JARVIS clones it to `~/projects/<slug>` and writes `.claude/settings.local.json` with the Section 7.2 allow and deny
rules. Then "tell SAT Dive to …" sends it work. Aliases help loose names: "the eye project" finds Retina.ai if
"eye" is an alias. Turn on branch protection for `main` in each project repo.

## Change the Usage Guard

All thresholds are settings, changed with `PUT /api/settings` (logged-in cookie required):

```json
{
  "plan": "max5x",
  "guard.weeklyReservePct": 25,
  "guard.thresholds": { "saver5h": 50, "saverWeek": 55, "essentials5h": 75, "essentialsWeek": 70, "routerOnly5h": 90 },
  "guard.overnightWindow": { "start": "00:30", "end": "06:30", "tz": "America/Chicago" }
}
```

Modes: Normal → Saver → Essentials → Router-only (Section 10.2). JARVIS stops its own work at
`100 - weeklyReservePct` percent of your weekly limit, and only relaxes a mode once usage is 5 points below the line.
"How much usage do I have?" reads the meter with no Claude call.

## Attach a laptop

1. Install Tailscale on the laptop and sign in to the same tailnet.
2. In JARVIS, create a device token: `POST /api/devices {"name": "macbook"}`. The answer includes the exact
   `claude mcp add` command with the token and hub URL. Revoke it any time with `DELETE /api/devices/macbook`.
3. Copy `channel/dist` and its `node_modules` (or the whole built repo) to the laptop, fix the path in that command,
   and run it.
4. Start Claude Code in any repo with `claude --dangerously-load-development-channels server:jarvis`.

It shows up as "attached: macbook · <folder>". Say "tell <folder> to …" to send it work. JARVIS can't start or stop
it, because it's the laptop's process.

## Develop

```bash
npm ci
npm run build && npm run lint && npm test     # zero Claude usage
npm run e2e -- --trace off                    # Playwright against a fake-backed server
```

## Things still to check on the box

These need a real Claude login, so they happen during install rather than in the test suite:
the Phase 2 brain live check ("What's 2+2?" and a news question), the Phase 3 sandbox task with a PR and the session in
the Claude app, the Phase 4 `curl example.com` approval, the Phase 5 by-ear check on Chrome and iPhone Safari, the
Phase 6 statusline percentages, and the Phase 7 smoke test. Also replace
`test/fixtures/screens/remote-control-prompt.txt` with a real capture of the Remote Control prompt.
