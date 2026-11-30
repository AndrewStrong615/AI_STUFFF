import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestApp, listen, fakeBox, until, wsClient, login } from '../helpers.js';
import { realChannel } from '../realChannel.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import type { App } from '../../server/src/app.js';
import type { UpdateRow } from '../../server/src/bus.js';

let app: App | undefined;
let cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup) await c();
  cleanup = [];
  await app?.fastify.close();
  app = undefined;
});

async function setup(script: import('../../server/src/adapters/fakes/fakeClaude.js').ScriptStep[] | null = [{ report: 'started', text: 'on it' }]) {
  const t = await makeTestApp({
    box: true, matchIntent, resolveProject,
    git: { clone: async (_u, dir) => { mkdirSync(join(dir, '.git'), { recursive: true }); } },
  }, { PROJECTS_DIR: mkdtempSync(join(tmpdir(), 'jp-')), AUTO_CONFIRM_DEV_CHANNEL: 'true', JARVIS_PLAN: 'max5x' });
  app = t.app;
  const port = await listen(app);
  const box = fakeBox(t, port, script);
  cleanup.push(box.closeAll);
  await app.core.addProject({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina', aliases: ['eye'] });
  await app.core.addProject({ name: 'SAT Dive', repoUrl: 'https://github.com/me/sat' });
  const updates: (UpdateRow & { say?: string; speak?: boolean })[] = [];
  app.bus.on('update', (u) => updates.push(u));
  return { ...t, port, box, updates };
}

describe('approvals (Phase 4, R12)', () => {
  it('a permission request makes an urgent update; "yes" sends {request_id, behavior: "allow"} exactly once', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to fetch example.com');
    await until(() => t.app.hub.isConnected('jw-retina'));
    const w = t.box.workers.get('jw-retina')!;
    const verdict = w.requestPermission({ tool_name: 'Bash', description: 'Run curl example.com', input_preview: 'curl example.com' }, 'req1');
    await until(() => t.updates.some((u) => u.kind === 'approval'));
    const u = t.updates.find((x) => x.kind === 'approval')!;
    expect(u).toMatchObject({ priority: 'urgent', speak: true, say: 'Retina.ai wants to run curl example.com. Allow?' });
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('waiting_approval');
    expect(t.app.core.pendingApprovals()[0]).toMatchObject({ request_id: 'req1', project: 'Retina.ai', input_preview: 'curl example.com' });
    expect(await t.app.core.router.route('yes')).toMatchObject({ text: 'Allowed. Retina.ai can go ahead.' });
    expect(await verdict).toBe('allow');
    expect(await t.app.core.router.route('yes')).toMatchObject({ text: "There's nothing waiting for approval." });
    await new Promise((r) => setTimeout(r, 50));
    expect(w.verdicts).toEqual([{ request_id: 'req1', behavior: 'allow' }]);
    expect(t.brain.calls).toBe(0);
  });

  it('"no" sends deny', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to fetch example.com');
    await until(() => t.app.hub.isConnected('jw-retina'));
    const v = t.box.workers.get('jw-retina')!.requestPermission({ tool_name: 'Bash', description: 'Run curl example.com' }, 'r2');
    await until(() => t.app.core.pendingApprovals().length === 1);
    expect(await t.app.core.router.route('no')).toMatchObject({ text: 'Denied. I told Retina.ai no.' });
    expect(await v).toBe('deny');
  });

  it('with two pending approvals, "yes" asks which one, and "yes 2" answers the second', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to a');
    await t.app.core.router.route('tell SAT Dive to b');
    await until(() => t.app.hub.isConnected('jw-retina') && t.app.hub.isConnected('jw-sat-dive'));
    const v1 = t.box.workers.get('jw-retina')!.requestPermission({ tool_name: 'Bash', description: 'Run curl example.com' }, 'a1');
    await until(() => t.app.core.pendingApprovals().length === 1);
    const v2 = t.box.workers.get('jw-sat-dive')!.requestPermission({ tool_name: 'Bash', description: 'Delete the build folder' }, 'b1');
    await until(() => t.app.core.pendingApprovals().length === 2);
    const ask = (await t.app.core.router.route('yes')) as { text: string };
    expect(ask.text).toBe('Which one: 1 or 2? 1, Retina.ai wants to run curl example.com. 2, SAT Dive wants to delete the build folder.');
    expect(await t.app.core.router.route('yes 2')).toMatchObject({ text: 'Allowed. SAT Dive can go ahead.' });
    expect(await v2).toBe('allow');
    expect(await t.app.core.router.route('no')).toMatchObject({ text: 'Denied. I told Retina.ai no.' });
    expect(await v1).toBe('deny');
  });

  it('the Allow button on the approval card (/ws approve) answers once', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to a');
    await until(() => t.app.hub.isConnected('jw-retina'));
    const w = t.box.workers.get('jw-retina')!;
    const v = w.requestPermission({ tool_name: 'Write', description: 'Write HELLO.md' }, 'card1');
    const browser = await wsClient(t.port, await login(t.app));
    cleanup.push(() => browser.close());
    const st = await browser.next((m) => m.type === 'state' && (m.approvals as unknown[]).length === 1);
    expect((st.approvals as { request_id: string }[])[0]!.request_id).toBe('card1');
    browser.send({ type: 'approve', request_id: 'card1', decision: 'allow' });
    browser.send({ type: 'approve', request_id: 'card1', decision: 'deny' });
    expect(await v).toBe('allow');
    await new Promise((r) => setTimeout(r, 50));
    expect(w.verdicts).toHaveLength(1);
  });

  it('muted updates are not spoken, but approvals still are', async () => {
    const t = await setup([{ report: 'started', text: 'on it' }, { report: 'progress', text: 'halfway' }]);
    await t.app.core.router.route('mute updates for 30 minutes');
    await t.app.core.router.route('tell Retina to a');
    await until(() => t.updates.some((u) => u.kind === 'progress'));
    expect(t.updates.find((u) => u.kind === 'started')!.speak).toBe(false);
    void t.box.workers.get('jw-retina')!.requestPermission({ tool_name: 'Bash', description: 'Run ls' }, 'm1');
    await until(() => t.updates.some((u) => u.kind === 'approval'));
    expect(t.updates.find((u) => u.kind === 'approval')!.speak).toBe(true);
  });

  it('end to end through the real jarvis-channel: permission_request in, verdict notification out', async () => {
    const t = await setup(null);
    t.sessions.onStart = async (s) => {
      t.sessions.screens.set(s.id, '❯ \n? for shortcuts');
      const ch = await realChannel(t.port, 'worker', s.id.replace(/^jw-/, ''));
      cleanup.push(ch.close);
      (t as unknown as { ch: typeof ch }).ch = ch;
    };
    await t.app.core.router.route('tell Retina to fetch example.com');
    const ch = (t as unknown as { ch: Awaited<ReturnType<typeof realChannel>> }).ch;
    await until(() => ch.notes.some((n) => n.method === 'notifications/claude/channel'));
    expect(ch.notes[0]!.params).toMatchObject({ content: 'fetch example.com', meta: { kind: 'task' } });
    expect(await ch.call('report', { kind: 'started', text: 'Plan: curl it.' })).toEqual({ ok: true });
    await ch.permission({ request_id: 'zz1', tool_name: 'Bash', description: 'Run curl example.com', input_preview: 'curl example.com' });
    await until(() => t.app.core.pendingApprovals().length === 1);
    await t.app.core.router.route('no');
    await until(() => ch.notes.some((n) => n.method === 'notifications/claude/channel/permission'));
    expect(ch.notes.find((n) => n.method === 'notifications/claude/channel/permission')!.params).toEqual({ request_id: 'zz1', behavior: 'deny' });
  });
});
