import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestApp, listen, fakeBox, until } from '../helpers.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup) await c(); cleanup = []; await app?.fastify.close(); app = undefined; });

async function setup(startIso = '2026-11-30T18:00:00Z') {
  let now = Date.parse(startIso);
  const t = await makeTestApp({
    box: true, realGuard: true, matchIntent, resolveProject, now: () => now,
    git: { clone: async (_u, dir) => { mkdirSync(join(dir, '.git'), { recursive: true }); } },
  }, { PROJECTS_DIR: mkdtempSync(join(tmpdir(), 'jg-')), JARVIS_PLAN: 'max5x' });
  app = t.app;
  const port = await listen(app);
  const box = fakeBox(t, port, [{ report: 'started', text: 'on it' }]);
  cleanup.push(box.closeAll);
  await app.core.addProject({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina' });
  const feed = async (five: number | null, week: number | null) => {
    const res = await fetch(`http://127.0.0.1:${port}/internal/statusline`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: 'brain', five_hour_pct: five, five_hour_resets_at: Math.floor(now / 1000) + 3600, seven_day_pct: week, seven_day_resets_at: Math.floor(now / 1000) + 86400 * 3 }) });
    expect(res.status).toBe(200);
  };
  return { ...t, port, box, feed, advance: (ms: number) => { now += ms; } };
}

describe('Usage Guard wired into the server (R19, R20)', () => {
  it('statusline readings move the mode and announce it; the router reads usage with no brain call', async () => {
    const t = await setup();
    const said: string[] = [];
    t.app.bus.on('update', (u) => { if (u.kind === 'guard') said.push(u.say ?? ''); });
    expect(t.app.core.guard.mode()).toBe('saver'); // unknown at boot
    await t.feed(20, 30);
    expect(t.app.core.guard.mode()).toBe('normal');
    await t.feed(20, 72);
    expect(t.app.core.guard.mode()).toBe('essentials');
    expect(said.at(-1)).toMatch(/72%.*Essentials/);
    expect(await t.app.core.router.route('how much usage do I have')).toMatchObject({ text: expect.stringMatching(/^Five-hour usage is 20%, resets in 1 hour\. Weekly is 72%, resets in 3 days\. I'm in Essentials mode\./) });
    expect((await t.app.fastify.inject({ url: '/healthz' })).json().guard_mode).toBe('essentials');
    expect(t.brain.calls).toBe(0);
  });

  it('Essentials refuses new project tasks without "override", and says why', async () => {
    const t = await setup();
    await t.feed(20, 72);
    const r = (await t.app.core.router.route('tell Retina to add tests')) as { text: string };
    expect(r.text).toMatch(/override/i);
    expect(t.sessions.starts).toHaveLength(0);
    expect(await t.app.core.router.route('tell Retina to add tests override')).toMatchObject({ text: 'Sent to Retina.ai.' });
  });

  it('at the reserve line running tasks get wrap_up and new ones are refused with the overnight offer', async () => {
    const t = await setup();
    await t.feed(20, 30);
    await t.app.core.router.route('tell Retina to big job');
    const w = () => t.box.workers.get('jw-retina')!;
    await until(() => !!t.box.workers.get('jw-retina') && w().messages.length === 1);
    w().wrapUpReply = false;
    await t.feed(20, 76);
    expect(t.app.core.guard.mode()).toBe('router_only');
    await until(() => w().messages.some((m) => m.kind === 'wrap_up'));
    const r = (await t.app.core.router.route('tell Retina to another job override')) as { text: string };
    expect(r.text).toMatch(/overnight|tonight/i);
    await t.app.core.handleUserText('explain eigenvalues', 'text');
    expect(t.brain.calls).toBe(0);
  });

  it('no reading for 30 minutes puts the Guard in Saver and usage shows unknown', async () => {
    const t = await setup();
    await t.feed(20, 30);
    expect(t.app.core.guard.mode()).toBe('normal');
    t.advance(31 * 60_000);
    t.app.core.guard.recompute?.();
    expect(t.app.core.guard.mode()).toBe('saver');
    expect(t.app.core.usage()).toMatchObject({ five_hour_pct: null, seven_day_pct: null });
  });

  it('"tonight" tasks wait for the overnight window, then run', async () => {
    const t = await setup('2026-11-30T20:00:00Z'); // 14:00 Central
    await t.feed(10, 20);
    expect(await t.app.core.router.route('tell Retina tonight to write tests for the parser')).toMatchObject({ text: 'Queued for Retina.ai tonight.' });
    await t.app.workers.tick();
    expect(t.sessions.starts).toHaveLength(0);
    t.advance(11 * 3600_000); // 01:00 Central
    await t.feed(10, 20);
    await t.app.workers.tick();
    await until(() => t.sessions.starts.length === 1);
  });

  it('busy minutes are recorded per session', async () => {
    const t = await setup();
    await t.feed(10, 20);
    await t.app.core.router.route('tell Retina to work');
    await until(() => (t.db.prepare("SELECT status FROM tasks").get() as { status: string }).status === 'running');
    t.advance(12 * 60_000);
    await t.app.core.router.route('stop Retina');
    expect((t.db.prepare('SELECT busy_minutes FROM session_minutes').get() as { busy_minutes: number }).busy_minutes).toBeCloseTo(12, 0);
  });
});
