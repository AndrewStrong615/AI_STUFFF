import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeTestApp } from '../helpers.js';
import { msUntilLocal } from '../../server/src/sessions/supervisor.js';

const fx = (n: string) => readFileSync(new URL(`../fixtures/screens/${n}`, import.meta.url), 'utf8');

/** Plays a sequence of screens: each `keys` call advances to the next screen. */
function playScreens(sessions: import('../../server/src/adapters/fakes/sessionAdapter.js').FakeSessionAdapter, id: string, screens: string[]) {
  let i = 0;
  sessions.screens.set(id, screens[0]!);
  sessions.onKeys = (sid) => {
    if (sid !== id) return;
    i = Math.min(i + 1, screens.length - 1);
    sessions.screens.set(id, screens[i]!);
  };
}

describe('supervisor: brain start and screens', () => {
  it('starts the brain with the Section 6 settings and answers trust, dev-channel and Remote Control screens', async () => {
    const t = await makeTestApp({}, { AUTO_CONFIRM_DEV_CHANNEL: 'true', BRAIN_DIR: '/home/jarvis/jarvis/brain' });
    const sup = t.app.supervisor;
    (sup.o as { pollMs?: number }).pollMs = 1;
    playScreens(t.sessions, 'brain', [fx('trust-folder.txt'), fx('dev-channel-warning.txt'), fx('remote-control-prompt.txt'), fx('ready.txt')]);
    expect(await sup.ensureBrain()).toBe('ready');
    expect(t.sessions.starts[0]).toEqual({ id: 'brain', cwd: '/home/jarvis/jarvis/brain', role: 'brain', model: 'sonnet', resume: false });
    expect(t.sessions.sentKeys.map((k) => k.keys)).toEqual([['Down', 'Enter'], ['Enter'], ['y', 'Enter']]);
    expect(t.app.core.store.getSession('brain')?.status).toBe('idle');
  });

  it('without auto-confirm, the dev-channel warning alerts the user and sends no keys', async () => {
    const t = await makeTestApp({}, { AUTO_CONFIRM_DEV_CHANNEL: 'false' });
    (t.app.supervisor.o as { pollMs?: number }).pollMs = 1;
    t.sessions.screens.set('brain', fx('dev-channel-warning.txt'));
    expect(await t.app.supervisor.ensureBrain()).toBe('needs_user');
    expect(t.sessions.sentKeys).toEqual([]);
    expect(t.app.core.store.updatesSince(0).at(-1)?.text).toMatch(/Confirm it over SSH: tmux attach -t jarvis-brain/);
  });

  it('an unexpected screen is logged and alerted, with no keys sent', async () => {
    const t = await makeTestApp({}, { AUTO_CONFIRM_DEV_CHANNEL: 'true' });
    (t.app.supervisor.o as { pollMs?: number }).pollMs = 1;
    t.sessions.screens.set('brain', fx('onboarding-security.txt'));
    expect(await t.app.supervisor.ensureBrain()).toBe('unexpected');
    expect(t.sessions.sentKeys).toEqual([]);
    expect(t.app.core.store.updatesSince(0).at(-1)?.text).toMatch(/unexpected screen/);
  });

  it('Remote Control is answered only the first time', async () => {
    const t = await makeTestApp({}, { AUTO_CONFIRM_DEV_CHANNEL: 'true' });
    (t.app.supervisor.o as { pollMs?: number }).pollMs = 1;
    playScreens(t.sessions, 'brain', [fx('remote-control-prompt.txt'), fx('ready.txt')]);
    expect(await t.app.supervisor.ensureBrain()).toBe('ready');
    await t.sessions.stop('brain');
    playScreens(t.sessions, 'brain', [fx('remote-control-prompt.txt'), fx('ready.txt')]);
    expect(await t.app.supervisor.ensureBrain()).toBe('unexpected');
  });

  it('restarts the brain when its context passes 50%', async () => {
    const t = await makeTestApp();
    (t.app.supervisor.o as { pollMs?: number }).pollMs = 1;
    t.sessions.screens.set('brain', fx('ready.txt'));
    await t.app.supervisor.ensureBrain();
    await t.app.supervisor.onBrainContext(40);
    expect(t.sessions.stops).toEqual([]);
    await t.app.supervisor.onBrainContext(55);
    expect(t.sessions.stops).toEqual(['brain']);
    expect(t.sessions.starts).toHaveLength(2);
  });

  it('nightly restart is scheduled for the next 04:00 local time', () => {
    const base = new Date(2026, 10, 30, 3, 0, 0);
    expect(msUntilLocal(4, 0, base)).toBe(60 * 60 * 1000);
    const after = new Date(2026, 10, 30, 5, 0, 0);
    expect(msUntilLocal(4, 0, after)).toBe(23 * 60 * 60 * 1000);
  });
});

describe('supervisor resends keys when a dialog ignores them', () => {
  it('sends again after 2 s on the same screen, at most 3 times', async () => {
    let now = 0;
    const t = await makeTestApp({ now: () => now }, { AUTO_CONFIRM_DEV_CHANNEL: 'true' });
    (t.app.supervisor.o as { pollMs?: number; sleep?: (ms: number) => Promise<void> }).pollMs = 500;
    (t.app.supervisor as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async (ms) => { now += ms; };
    t.sessions.screens.set('brain', fx('trust-folder.txt'));
    let sends = 0;
    t.sessions.onKeys = () => { sends++; if (sends === 2) t.sessions.screens.set('brain', fx('ready.txt')); };
    expect(await t.app.supervisor.ensureBrain()).toBe('ready');
    expect(sends).toBe(2);
  });
});
