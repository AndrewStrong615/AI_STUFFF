#!/usr/bin/env node
// JARVIS usage meter (SPEC Section 10.1).
//
// Claude Code runs this as its status line command and pipes a JSON snapshot to stdin
// on every screen update. We pull the plan usage windows and the context percentage out
// of it, POST them to JARVIS on localhost without waiting for an answer, and print one
// short line such as "5h 34% · wk 52% · ctx 18%".
//
// Rules: no dependencies, never throw, exit fast. Claude Code cancels an in-flight
// status line script when the next update arrives, so the POST is capped at 300 ms.
// Field names are checked against Claude Code 2.1.332 and its docs (docs/VERIFY.md).

import { request } from 'node:http';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const POST_CAP_MS = 300;
const STDIN_CAP_MS = 1000;
const STDIN_MAX_BYTES = 1024 * 1024;

/** A finite number, or null. Mirrors jq's `// empty` fallback. */
function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function obj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** Pick the fields JARVIS needs out of Claude Code's status line JSON. Missing → null. */
export function extract(input) {
  const root = obj(input) ?? {};
  const rl = obj(root.rate_limits) ?? {};
  const five = obj(rl.five_hour) ?? {};
  const week = obj(rl.seven_day) ?? {};
  const spend = obj(rl.spend_limit);
  const ctx = obj(root.context_window) ?? {};
  return {
    five_hour_pct: num(five.used_percentage),
    five_hour_resets_at: num(five.resets_at),
    seven_day_pct: num(week.used_percentage),
    seven_day_resets_at: num(week.resets_at),
    context_pct: num(ctx.used_percentage),
    // Only sent behind a Claude apps gateway with a spend limit (see docs/VERIFY.md).
    spend_limit: spend
      ? {
          used_percentage: num(spend.used_percentage),
          resets_at: num(spend.resets_at),
          used_usd: num(spend.used_usd),
          limit_usd: num(spend.limit_usd),
          period: typeof spend.period === 'string' ? spend.period : null,
        }
      : null,
  };
}

/** The one line Claude Code shows. Missing parts are left out. */
export function formatLine(s) {
  const parts = [];
  const pct = (v) => `${Math.round(v)}%`;
  if (s.five_hour_pct !== null) parts.push(`5h ${pct(s.five_hour_pct)}`);
  if (s.seven_day_pct !== null) parts.push(`wk ${pct(s.seven_day_pct)}`);
  if (s.context_pct !== null) parts.push(`ctx ${pct(s.context_pct)}`);
  if (s.spend_limit && s.spend_limit.used_percentage !== null) parts.push(`spend ${pct(s.spend_limit.used_percentage)}`);
  return parts.join(' · ');
}

/** POST the sample and resolve when it is answered, fails, or the cap passes. Never rejects. */
function post(port, body) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        req.destroy();
      } catch {
        /* ignore */
      }
      resolve();
    };
    const data = Buffer.from(JSON.stringify(body));
    let req;
    try {
      req = request({
        host: '127.0.0.1',
        port,
        path: '/internal/statusline',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': data.length },
      });
    } catch {
      resolve();
      return;
    }
    req.on('response', (res) => {
      res.resume();
      finish();
    });
    req.on('error', finish);
    setTimeout(finish, POST_CAP_MS).unref();
    req.end(data);
  });
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    if (process.stdin.isTTY) return finish();
    process.stdin.on('data', (c) => {
      size += c.length;
      if (size <= STDIN_MAX_BYTES) chunks.push(c);
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    setTimeout(finish, STDIN_CAP_MS).unref();
  });
}

async function main() {
  let input = null;
  try {
    input = JSON.parse(await readStdin());
  } catch {
    input = null;
  }
  const sample = extract(input);
  const portRaw = process.env.JARVIS_PORT;
  const port = portRaw && /^\d+$/.test(portRaw) ? Number(portRaw) : 8080;
  const session = process.env.JARVIS_SESSION;
  const sending = input === null ? Promise.resolve() : post(port, { session: session ? session : null, ...sample });
  // Print first so the line shows even if Claude Code cancels us while the POST is in flight.
  try {
    process.stdout.write(formatLine(sample) + '\n');
  } catch {
    /* ignore */
  }
  await sending;
}

// Run only when executed directly, so tests can import extract/formatLine.
const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}
