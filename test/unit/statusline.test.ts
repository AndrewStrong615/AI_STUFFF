import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extract, formatLine, POST_CAP_MS } from '../../bin/statusline.js';

// Section 10.1: bin/statusline.js. Runs the real script as a child process against a local
// HTTP server. No Claude Code and no Claude usage involved.

const SCRIPT = fileURLToPath(new URL('../../bin/statusline.js', import.meta.url));
const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/statusline/${name}`, import.meta.url)), 'utf8');

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

function run(stdin: string, env: Record<string, string> = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(process.execPath, [SCRIPT], {
      env: { PATH: process.env.PATH ?? '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr, ms: Date.now() - start }));
    child.stdin.end(stdin);
  });
}

let server: Server | null = null;
afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server!.close(r));
    server = null;
  }
});

/** A server that records POST bodies. `answer: false` accepts the request and never replies. */
async function listen(answer: boolean): Promise<{ port: number; bodies: unknown[]; paths: string[] }> {
  const bodies: unknown[] = [];
  const paths: string[] = [];
  server = createServer((req: IncomingMessage, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      paths.push(`${req.method} ${req.url}`);
      try {
        bodies.push(JSON.parse(data));
      } catch {
        bodies.push(data);
      }
      if (answer) res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { port: (server!.address() as AddressInfo).port, bodies, paths };
}

describe('statusline extract/formatLine', () => {
  it('reads both windows and the context percentage', () => {
    const s = extract(JSON.parse(fixture('full.json')));
    expect(s).toEqual({
      five_hour_pct: 34.4,
      five_hour_resets_at: 1764480000,
      seven_day_pct: 51.6,
      seven_day_resets_at: 1764900000,
      context_pct: 18,
      spend_limit: null,
    });
    expect(formatLine(s)).toBe('5h 34% · wk 52% · ctx 18%');
  });

  it('treats every missing or non-numeric field as null', () => {
    const s = extract(JSON.parse(fixture('no-rate-limits.json')));
    expect(s.five_hour_pct).toBeNull();
    expect(s.seven_day_pct).toBeNull();
    expect(s.context_pct).toBeNull();
    expect(formatLine(s)).toBe('');
    expect(extract(null).five_hour_pct).toBeNull();
    expect(extract({ rate_limits: { five_hour: { used_percentage: '34' } } }).five_hour_pct).toBeNull();
  });

  it('handles one window missing', () => {
    const s = extract(JSON.parse(fixture('week-only.json')));
    expect(s.five_hour_pct).toBeNull();
    expect(s.seven_day_pct).toBe(71);
    expect(formatLine(s)).toBe('wk 71% · ctx 7%');
  });

  it('passes spend_limit through when a gateway reports one', () => {
    const s = extract(JSON.parse(fixture('spend-limit.json')));
    expect(s.spend_limit).toEqual({
      used_percentage: 62.8,
      resets_at: 1740787200,
      used_usd: 314.12,
      limit_usd: 500,
      period: 'monthly',
    });
    expect(formatLine(s)).toBe('ctx 40% · spend 63%');
  });
});

describe('statusline script', () => {
  it('POSTs the sample with JARVIS_SESSION and prints one line', async () => {
    const srv = await listen(true);
    const r = await run(fixture('full.json'), { JARVIS_PORT: String(srv.port), JARVIS_SESSION: 'jarvis-brain' });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('5h 34% · wk 52% · ctx 18%\n');
    expect(r.stderr).toBe('');
    expect(srv.paths).toEqual(['POST /internal/statusline']);
    expect(srv.bodies).toEqual([
      {
        session: 'jarvis-brain',
        five_hour_pct: 34.4,
        five_hour_resets_at: 1764480000,
        seven_day_pct: 51.6,
        seven_day_resets_at: 1764900000,
        context_pct: 18,
        spend_limit: null,
      },
    ]);
  });

  it('sends session null and null windows when they are missing', async () => {
    const srv = await listen(true);
    const r = await run(fixture('no-rate-limits.json'), { JARVIS_PORT: String(srv.port) });
    expect(r.code).toBe(0);
    expect(srv.bodies).toEqual([
      {
        session: null,
        five_hour_pct: null,
        five_hour_resets_at: null,
        seven_day_pct: null,
        seven_day_resets_at: null,
        context_pct: null,
        spend_limit: null,
      },
    ]);
  });

  it(`gives up on a server that never answers after ~${POST_CAP_MS} ms`, async () => {
    const srv = await listen(false);
    const r = await run(fixture('full.json'), { JARVIS_PORT: String(srv.port) });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('5h 34% · wk 52% · ctx 18%\n');
    expect(srv.bodies).toHaveLength(1); // the request did go out
    expect(r.ms).toBeGreaterThanOrEqual(POST_CAP_MS - 20);
    expect(r.ms).toBeLessThan(POST_CAP_MS + 1200); // cap plus Node start-up on a slow CI box
  });

  it('exits 0 quietly when JARVIS is not running', async () => {
    const srv = await listen(true);
    const port = srv.port;
    server!.close();
    server = null;
    const r = await run(fixture('week-only.json'), { JARVIS_PORT: String(port) });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('wk 71% · ctx 7%\n');
    expect(r.stderr).toBe('');
  });

  it('never throws on bad input and does not POST it', async () => {
    const srv = await listen(true);
    const r = await run('not json{', { JARVIS_PORT: String(srv.port) });
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(srv.bodies).toHaveLength(0);
  });
});
