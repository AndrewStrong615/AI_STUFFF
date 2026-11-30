/**
 * Phase 7 live smoke test (uses a little real Claude usage: one small task).
 * Run on the box after install:  JARVIS_PASSPHRASE=... npx tsx scripts/smoke-live.ts [repo-url]
 * Sends one task to jarvis-sandbox, waits for done (10 min limit), checks for the PR, prints PASS.
 */
import WebSocket from 'ws';

const BASE = process.env.JARVIS_URL ?? 'http://127.0.0.1:8080';
const PASS = process.env.JARVIS_PASSPHRASE ?? '';
const REPO = process.argv[2] ?? process.env.SMOKE_REPO ?? '';
const LIMIT_MS = 10 * 60_000;

function fail(msg: string): never {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

async function main(): Promise<void> {
  if (!PASS) fail('set JARVIS_PASSPHRASE');
  const health = await fetch(`${BASE}/healthz`).then((r) => r.json() as Promise<{ ok: boolean }>);
  if (!health.ok) fail(`/healthz not ok: ${JSON.stringify(health)}`);

  const login = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: PASS }) });
  if (login.status !== 200) fail(`login returned ${login.status}`);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
  const api = (path: string, init: RequestInit = {}) => fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });

  const state = (await (await api('/api/state')).json()) as { projects: { slug: string; name: string }[] };
  if (!state.projects.some((p) => p.slug === 'jarvis-sandbox')) {
    if (!REPO) fail('jarvis-sandbox is not a project yet; pass its GitHub URL: npx tsx scripts/smoke-live.ts https://github.com/<you>/jarvis-sandbox');
    const add = await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'jarvis-sandbox', repoUrl: REPO }) });
    if (add.status !== 200) fail(`adding jarvis-sandbox returned ${add.status}: ${await add.text()}`);
    console.log('added jarvis-sandbox');
  }
  const since = ((await (await api('/api/updates?since=0')).json()) as { updates: { id: number }[] }).updates.at(-1)?.id ?? 0;

  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws`, { headers: { cookie } });
  const replies: string[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as { type: string; text?: string; say?: string; kind?: string };
    if (m.type === 'assistant_text' && m.text) { replies.push(m.text); console.log(`JARVIS: ${m.text}`); }
    if (m.type === 'update') console.log(`update [${m.kind}]: ${m.say ?? m.text}`);
  });
  await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  ws.send(JSON.stringify({ type: 'user_text', channel: 'text', text: `tell jarvis sandbox to Create HELLO.md with one line that says hello ${stamp}.` }));

  const start = Date.now();
  let done: { kind: string; text: string } | undefined;
  while (Date.now() - start < LIMIT_MS) {
    await new Promise((r) => setTimeout(r, 5000));
    const ups = ((await (await api(`/api/updates?since=${since}`)).json()) as { updates: { session_id: string; kind: string; text: string }[] }).updates
      .filter((u) => u.session_id === 'jw-jarvis-sandbox');
    const approval = ups.find((u) => u.kind === 'approval');
    if (approval) console.log(`(approval pending: ${approval.text} — answer it in JARVIS)`);
    done = ups.find((u) => u.kind === 'done') ?? ups.find((u) => u.kind === 'failed');
    if (done) break;
  }
  if (!done) fail('no done report within 10 minutes');
  if (done.kind === 'failed') fail('the sandbox session failed');

  ws.send(JSON.stringify({ type: 'user_text', channel: 'text', text: "read me jarvis sandbox's summary" }));
  await new Promise((r) => setTimeout(r, 1500));
  ws.close();
  const summary = replies.at(-1) ?? '';
  if (!/https:\/\/github\.com\/\S+\/pull\/\d+/.test(summary)) fail(`no PR link in the summary: ${summary}`);
  console.log('PASS');
}

main().catch((e: unknown) => fail(String(e)));
