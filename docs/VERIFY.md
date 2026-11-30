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
| Channel capabilities `experimental: {'claude/channel': {}, 'claude/channel/permission': {}}`, `tools: {}`, `instructions` | channels reference (code.claude.com/docs/en/channels-reference) | As in Section 7.1. `claude/channel` is required; `claude/channel/permission` opts in to permission relay (before 2.1.234, `false` also counted as declared, so omit rather than set false). |
| Inbound message `notifications/claude/channel` `{content, meta}` | channels reference; Claude Code 2.1.332 bundle schema | `content: string`, `meta: Record<string,string>` optional. Bundle checks meta keys with `^[a-zA-Z_][a-zA-Z0-9_]*$` and drops others (logged). `kind` and `msg_id` pass. `source` attribute is set from the server name. Not acknowledged; dropped silently if the session didn't load the channel. |
| Permission request `notifications/claude/channel/permission_request` | channels reference; 2.1.332 bundle | Four string fields: `request_id` (5 lowercase letters a–z without `l`), `tool_name`, `description`, `input_preview` (JSON-shaped text, sanitized, ≤3,500 code points per top-level field from 2.1.211, credentials `[REDACTED]` from 2.1.234). Relay needs 2.1.234+ to have registered the server as a channel for the session. jarvis-channel accepts `input_preview` as optional to match server/src/protocol.ts. |
| Verdict `notifications/claude/channel/permission` `{request_id, behavior}` | channels reference; 2.1.332 bundle (`behavior: z.enum(["allow","deny"])`) | Confirmed. Only an ID Claude Code issued is accepted; a wrong ID is dropped silently. If the terminal answers first, the remote verdict is ignored. |
| MCP SDK API (`Server`, `setNotificationHandler` with a Zod `method` literal, `InMemoryTransport.createLinkedPair`) | `@modelcontextprotocol/sdk` 1.32.2 types, zod 4.6.7 | `setNotificationHandler(schema, handler)` routes by the schema's `method` literal; SDK accepts zod `^3.25 \|\| ^4`. Tool JSON Schemas generated with `z.toJSONSchema`. |
| ntfy non-ASCII `Title` (RFC 2047) | docs.ntfy.sh/publish, "Message title" (read 2026-11-30) | "ntfy supports UTF-8 in HTTP headers, but not every library or programming language does … you may also encode any header (including the title) as RFC 2047, e.g. `=?UTF-8?B?8J+HqfCfh6o=?=` (base64), or `=?UTF-8?Q?=C3=84pfel?=`". Node's fetch would send `·` as a Latin-1 byte, so `server/src/notify/ntfy.ts` B-encodes any non-ASCII header value. Confirm the title renders on the phone in the Phase 7 smoke test. |
| ntfy `Priority` / `Click` headers | docs.ntfy.sh/publish | `X-Priority` alias `Priority`; `high` = 4 (`urgent`/`max` = 5). `X-Click` alias `Click` takes a URL. Bodies over 4,096 bytes become attachments, so the 300-char cap keeps pushes as plain messages. |

## Usage Guard: R20 vs the weekly reserve (Phase 6)

SPEC.md R20 says "fake a reading of 80% weekly → Essentials", but Section 10.2 puts Router-only at the weekly
reserve line, which is 75% with the default `guard.weeklyReservePct` of 25. With the defaults, 80% weekly is
therefore Router-only, not Essentials. Decision (2026-11-30): keep the 25% default, because protecting andrew's own
usage is the spec's priority. The R20 test in `test/unit/guard.test.ts` runs with `weeklyReservePct: 15` (line at
85%) so both rules are checked. The reserve is a setting: change it with `PUT /api/settings`
`{"guard.weeklyReservePct": <n>}`; the Router-only weekly line is always `100 - n`.
