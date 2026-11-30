import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { makeTestApp, listen, until, login, fakeClaude } from '../helpers.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import type { App } from '../../server/src/app.js';
import { FakeClaude } from '../../server/src/adapters/fakes/fakeClaude.js';

let app: App | undefined;
let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup) await c(); cleanup = []; await app?.fastify.close(); app = undefined; });

async function setup(github?: { recentActivity: (p: unknown) => Promise<{ branches: { name: string; sha: string; date: string }[]; pulls: { number: number; url: string; title: string; head: string; created_at: string }[] }> }) {
  let now = Date.parse('2026-11-30T12:00:00Z');
  const t = await makeTestApp({
    box: true, matchIntent, resolveProject, now: () => now, github: github as never,
    git: { clone: async (_u, dir) => { mkdirSync(join(dir, '.git'), { recursive: true }); } },
  }, { PROJECTS_DIR: mkdtempSync(join(tmpdir(), 'j6-')), JARVIS_PUBLIC_URL: 'https://jarvis.tail.ts.net' });
  app = t.app;
  const port = await listen(app);
  await app.core.addProject({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina', aliases: ['eye'] });
  return { ...t, port, advance: (ms: number) => { now += ms; } };
}

describe('cloud sessions (R22)', () => {
  it('"start a cloud task on Retina: …" runs claude --cloud in the project folder and saves the session', async () => {
    const t = await setup();
    const r = await t.app.core.router.route('start a cloud task on Retina: fix the flaky test');
    expect(r).toMatchObject({ handled: true, text: 'Started a cloud task on Retina.ai. You\'ll see it in the Claude app.' });
    expect(t.cloud.starts).toEqual([{ cwd: join(t.env.PROJECTS_DIR, 'retina'), task: 'fix the flaky test' }]);
    expect(t.app.core.sessions().find((s) => s.kind === 'cloud')).toMatchObject({ id: 'session_fake1', url: 'https://claude.ai/code/session_fake1', project_slug: 'retina', status: 'busy' });
    expect(t.brain.calls).toBe(0);
  });

  it('a follow-up queues a message; {ok:false} is spoken as an error', async () => {
    const t = await setup();
    await t.app.core.router.route('start a cloud task on Retina: fix the flaky test');
    expect(await t.app.core.messageCloud('that cloud task', 'add a comment')).toEqual({ ok: true });
    expect(t.cloud.sends).toEqual([{ sessionId: 'session_fake1', text: 'add a comment' }]);
    t.cloud.archived.add('session_fake1');
    const said: string[] = [];
    t.app.bus.on('update', (u) => said.push(u.say ?? ''));
    expect(await t.app.core.messageCloud('Retina', 'more')).toEqual({ ok: false, error: 'session is archived' });
    expect(said).toEqual(['The cloud follow-up failed: session is archived.']);
  });

  it('"stop" on a cloud-only project sends "Stop now and summarize."', async () => {
    const t = await setup();
    await t.app.core.router.route('start a cloud task on Retina: fix it');
    expect(await t.app.core.router.route('stop Retina')).toMatchObject({ text: 'Stopping Retina.ai.' });
    expect(t.cloud.sends.at(-1)).toEqual({ sessionId: 'session_fake1', text: 'Stop now and summarize.' });
  });

  it('adds an existing session by URL', async () => {
    const t = await setup();
    const res = await t.app.fastify.inject({ method: 'POST', url: '/api/cloud-sessions', headers: { cookie: await login(t.app) }, payload: { url: 'https://claude.ai/code/session_01XYZ', project: 'retina' } });
    expect(res.json()).toEqual({ ok: true, session_id: 'session_01XYZ' });
    expect(await t.app.core.messageCloud('session_01XYZ', 'hi')).toEqual({ ok: true });
  });

  it('GitHub polling speaks new branches and PRs as done; quiet for 3 hours shows "probably finished"', async () => {
    let act = { branches: [] as { name: string; sha: string; date: string }[], pulls: [] as { number: number; url: string; title: string; head: string; created_at: string }[] };
    const t = await setup({ recentActivity: async () => act });
    await t.app.core.router.route('start a cloud task on Retina: fix it');
    const said: string[] = [];
    t.app.bus.on('update', (u) => said.push(u.say ?? ''));
    await t.app.cloud.poll();
    expect(said).toEqual([]);
    act = { branches: [{ name: 'claude/fix-it', sha: 'a', date: '' }], pulls: [{ number: 7, url: 'https://github.com/me/retina/pull/7', title: 'Fix', head: 'claude/fix-it', created_at: '' }] };
    await t.app.cloud.poll();
    await t.app.cloud.poll();
    expect(said).toEqual(["Retina.ai's cloud task opened PR."]);
    expect(t.app.core.store.updatesSince(0).at(-1)).toMatchObject({ kind: 'done', text: 'The cloud task opened PR https://github.com/me/retina/pull/7.' });
    t.advance(3 * 3600_000 + 1);
    await t.app.cloud.poll();
    expect(t.app.core.store.getSession('session_fake1')!.status).toBe('unknown');
    expect(t.app.core.lastReport('retina')).toBeNull();
  });
});

describe('attached sessions (R23)', () => {
  it('a device token lets a laptop attach, take a task and report; revoking it disconnects', async () => {
    const t = await setup();
    const res = await t.app.fastify.inject({ method: 'POST', url: '/api/devices', headers: { cookie: await login(t.app) }, payload: { name: 'MacBook' } });
    const d = res.json() as { name: string; token: string; hub_url: string; command: string };
    expect(d).toMatchObject({ name: 'macbook', hub_url: 'wss://jarvis.tail.ts.net/hub' });
    expect(d.command).toContain('JARVIS_ROLE=attached');
    const lap = new FakeClaude({ url: `ws://127.0.0.1:${t.port}/hub`, token: d.token, role: 'attached', session: 'macbook:site', device: 'spoofed', cwd: '/Users/a/code/site' });
    lap.script = [{ report: 'started', text: 'on it' }, { report: 'done', text: 'Did it.', branch: 'jarvis/x' }];
    await lap.connect();
    cleanup.push(() => lap.close());
    await until(() => t.app.core.sessions().some((s) => s.kind === 'attached'));
    expect(t.app.core.sessions().find((s) => s.kind === 'attached')).toMatchObject({ id: 'att-macbook-1', label: 'macbook · /Users/a/code/site' });
    expect(await t.app.core.router.route("what's running")).toMatchObject({ text: expect.stringContaining('attached macbook · /Users/a/code/site is idle') });
    expect(await t.app.core.router.route('tell site to update the footer')).toMatchObject({ text: 'Sent to site.' });
    await until(() => t.app.core.store.updatesSince(0).some((u) => u.kind === 'done'));
    expect(lap.messages[0]).toMatchObject({ kind: 'task', text: 'update the footer' });
    expect(await t.app.core.router.route('stop site')).toMatchObject({ text: "site isn't running." });
    expect(t.sessions.starts).toEqual([]);
    await t.app.fastify.inject({ method: 'DELETE', url: '/api/devices/macbook', headers: { cookie: await login(t.app) } });
    await until(() => !t.app.hub.isConnected('att-macbook-1'));
    const again = new WebSocket(`ws://127.0.0.1:${t.port}/hub`, { headers: { authorization: `Bearer ${d.token}` } });
    expect(await new Promise<number>((r) => again.on('unexpected-response', (_q, x) => r(x.statusCode ?? 0)))).toBe(401);
  });

  it('a device token cannot pose as the brain or a box worker', async () => {
    const t = await setup();
    const d = t.app.devices.create('laptop');
    const f = new FakeClaude({ url: `ws://127.0.0.1:${t.port}/hub`, token: d.token, role: 'brain', session: 'brain' });
    await f.connect();
    cleanup.push(() => f.close());
    await new Promise((r) => setTimeout(r, 50));
    expect(t.app.hub.isConnected('brain')).toBe(false);
  });
});

describe('/internal/statusline', () => {
  it('accepts samples from localhost, stores them and the session context', async () => {
    const t = await setup();
    const res = await fetch(`http://127.0.0.1:${t.port}/internal/statusline`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: 'retina', five_hour_pct: 34, five_hour_resets_at: 1764500000, seven_day_pct: 52, seven_day_resets_at: 1764900000, context_pct: 18 }),
    });
    expect(res.status).toBe(200);
    expect(t.db.prepare('SELECT session_id, five_hour_pct, seven_day_pct, context_pct FROM usage_samples').all()).toEqual([{ session_id: 'jw-retina', five_hour_pct: 34, seven_day_pct: 52, context_pct: 18 }]);
    expect(t.app.core.store.getSession('jw-retina')!.context_pct).toBe(18);
  });

  it('refuses requests that came through a proxy (Tailscale Serve)', async () => {
    const t = await setup();
    const res = await fetch(`http://127.0.0.1:${t.port}/internal/statusline`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.5' }, body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('alerts once a day when spend_limit shows extra-usage spending', async () => {
    const t = await setup();
    const post = () => fetch(`http://127.0.0.1:${t.port}/internal/statusline`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 'brain', spend_limit: { used: 3.2 } }) });
    await post(); await post();
    expect(t.app.core.store.updatesSince(0).filter((u) => u.text.includes('extra usage off'))).toHaveLength(1);
  });
});

void fakeClaude;
