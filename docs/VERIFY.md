# VERIFY log

Checks the spec marks VERIFY, with what was found. Re-check on the box after every Claude Code update.

| Item | Checked against | Finding |
|---|---|---|
| `--dangerously-load-development-channels server:jarvis` | Claude Code 2.1.332 (build sandbox) | Accepted (hidden from `--help`). `--channels` also exists and requires `server:<name>` or `plugin:<name>@<marketplace>` tags. |
| `--remote-control [name]` | `claude --help`, 2.1.332 | Exists: "Start an interactive session with Remote Control enabled (optionally named)". Combination with the channels flag still to confirm on the box (Phase 3 live check). |
| `--continue` / `-c` | `claude --help` | "Continue the most recent conversation in the current directory". |
| `--model <model>` | `claude --help` | Accepts aliases such as `sonnet`. |
| `--cloud [description\|session_id\|url]` | `claude --help` | "Create a cloud session with the given description, or attach to an existing one by session ID or claude.ai/code URL". |
| `-p … --output-format json` | `claude --help` | `--output-format` only works with `--print`. |
| `claude mcp add --scope user jarvis -- node …` | `claude mcp add --help` | Syntax `claude mcp add [options] <name> <commandOrUrl> [args...]`; `-s, --scope` local/user/project; `-e KEY=value` for env. |
