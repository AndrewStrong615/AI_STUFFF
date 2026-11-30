import bcrypt from 'bcryptjs';
import WebSocket from 'ws';
import { loadEnv, type Env } from '../server/src/env.js';
import { openDb } from '../server/src/db/db.js';
import { buildApp, type AppDeps, type App } from '../server/src/app.js';
import { QueueOnlyWorkers, StaticGuard } from '../server/src/core.js';
import { FakeSessionAdapter } from '../server/src/adapters/fakes/sessionAdapter.js';
import { FakeCloudAdapter } from '../server/src/adapters/fakes/cloudAdapter.js';
import { FakeBrain } from '../server/src/adapters/fakes/fakeBrain.js';
import { FakeClaude, type FakeClaudeOptions } from '../server/src/adapters/fakes/fakeClaude.js';
import type { IntentMatch, ProjectRef, ResolveResult } from '../server/src/router/types.js';

export const PASSPHRASE = 'correct horse battery staple';
const HASH = bcrypt.hashSync(PASSPHRASE, 4);

export function testEnv(over: Record<string, string> = {}): Env {
  return loadEnv({
    DATABASE_PATH: ':memory:', SESSION_SECRET: 'test-secret-test-secret-test-secret', JARVIS_HUB_TOKEN: 'hubtoken',
    JARVIS_PASSPHRASE_HASH: HASH, ...over,
  });
}

/** Simple stand-ins so server tests don't depend on the real matcher/resolver. */
export function stubMatch(text: string): IntentMatch | null {
  const t = text.toLowerCase().trim();
  if (t === "what's running") return { intent: 'list' };
  let m = /^what's (.+) doing$/.exec(t);
  if (m) return { intent: 'status', project: m[1] };
  m = /^tell (\S+) to (.+)$/.exec(t);
  if (m) return { intent: 'send', project: m[1], task: m[2] };
  m = /^stop (.+)$/.exec(t);
  if (m) return { intent: 'stop', project: m[1] };
  if (t === 'yes') return { intent: 'approve' };
  if (t === 'no') return { intent: 'deny' };
  if (t === 'repeat') return { intent: 'repeat' };
  if (t === 'how much usage do i have') return { intent: 'usage' };
  return null;
}
export function stubResolve(q: string, projects: ProjectRef[]): ResolveResult {
  const hits = projects.filter((p) => p.name.toLowerCase().startsWith(q.toLowerCase()) || p.aliases.includes(q.toLowerCase()));
  if (hits.length === 1) return { status: 'found', project: hits[0]! };
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.slice(0, 3) };
  return { status: 'not_found' };
}

export async function makeTestApp(over: Partial<AppDeps> & { hubBrain?: boolean; box?: boolean; realGuard?: boolean } = {}, envOver: Record<string, string> = {}) {
  const sessions = new FakeSessionAdapter();
  const cloud = new FakeCloudAdapter();
  const brain = over.hubBrain ? undefined : new FakeBrain();
  const box = over.box;
  const realGuard = over.realGuard;
  delete over.hubBrain;
  delete over.box;
  delete over.realGuard;
  const env = testEnv(envOver);
  const deps: AppDeps = {
    env, db: openDb(':memory:'), sessions, cloud, brain,
    matchIntent: stubMatch, resolveProject: stubResolve,
    countTmux: async () => sessions.list().length,
    // Most tests run with a fixed Normal-mode guard; Phase 6 tests opt into the real one.
    ...(realGuard ? {} : { guard: new StaticGuard(env.JARVIS_PLAN) }),
    ...over,
  };
  const app = await buildApp(deps);
  if (!box && !over.workers) app.core.workers = new QueueOnlyWorkers(app.core.store);
  if (deps.brain instanceof FakeBrain) deps.brain.reply = (id, text) => app.core.brainReply(id, text);
  return { app, sessions, cloud, brain: brain!, db: deps.db, env };
}

export async function fakeClaude(port: number, o: Partial<FakeClaudeOptions> & { role: FakeClaudeOptions['role']; session: string }) {
  const f = new FakeClaude({ url: `ws://127.0.0.1:${port}/hub`, token: 'hubtoken', ...o });
  await f.connect();
  return f;
}

export async function until(pred: () => boolean | Promise<boolean>, timeoutMs = 3000, stepMs = 10): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('until: condition not met');
}

export async function login(app: App): Promise<string> {
  const res = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { passphrase: PASSPHRASE } });
  if (res.statusCode !== 200) throw new Error(`login failed ${res.statusCode}`);
  const c = res.cookies.find((x) => x.name === 'jarvis_session');
  return `jarvis_session=${c!.value}`;
}

export async function listen(app: App): Promise<number> {
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.fastify.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return addr.port;
}

/** A browser-like /ws client that collects every message it receives. */
export async function wsClient(port: number, cookie?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: cookie ? { cookie } : {} });
  const received: Record<string, unknown>[] = [];
  const waiters: { pred: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }[] = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as Record<string, unknown>;
    received.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); ws.once('unexpected-response', (_r, resp) => rej(new Error(`HTTP ${resp.statusCode}`))); });
  return {
    ws, received,
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: (pred: (m: Record<string, unknown>) => boolean, timeoutMs = 3000) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const hit = received.find(pred);
        if (hit) { received.splice(received.indexOf(hit), 1); return resolve(hit); }
        const t = setTimeout(() => reject(new Error('timeout waiting for ws message')), timeoutMs);
        waiters.push({ pred, resolve: (m) => { clearTimeout(t); received.splice(received.indexOf(m), 1); resolve(m); } });
      }),
    close: () => ws.close(),
  };
}

export function seedProjects(app: App): void {
  app.core.projectsSvc.add({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina', aliases: ['eye'] });
  app.core.projectsSvc.add({ name: 'SAT Dive', repoUrl: 'https://github.com/me/sat-dive' });
}

/**
 * A fake box: every worker the supervisor starts gets a ready screen and a FakeClaude
 * worker connected to the hub, as if Claude Code had loaded jarvis-channel.
 */
export function fakeBox(t: Awaited<ReturnType<typeof makeTestApp>>, port: number, script?: import('../server/src/adapters/fakes/fakeClaude.js').ScriptStep[] | null) {
  const workers = new Map<string, FakeClaude>();
  (t.app.supervisor.o as { pollMs?: number }).pollMs = 1;
  t.sessions.onStart = async (s) => {
    if (s.role !== 'worker') return;
    t.sessions.screens.set(s.id, READY_SCREEN);
    const f = new FakeClaude({ url: `ws://127.0.0.1:${port}/hub`, token: 'hubtoken', role: 'worker', session: s.id.replace(/^jw-/, '') });
    if (script !== undefined) f.script = script;
    workers.set(s.id, f);
    await f.connect();
  };
  return { workers, closeAll: () => { for (const f of workers.values()) f.close(); } };
}

export const READY_SCREEN = '────\n❯ \n────\n  ? for shortcuts\n';

export const SIMPLE_SCRIPT: import('../server/src/adapters/fakes/fakeClaude.js').ScriptStep[] = [
  { report: 'started', text: 'Plan: add HELLO.md on a new branch.' },
  { report: 'progress', text: 'Wrote HELLO.md.' },
  { report: 'done', text: 'Created HELLO.md with one line. Pushed the branch.', branch: 'jarvis/hello' },
];
