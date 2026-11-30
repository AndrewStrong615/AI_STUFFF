import { describe, it, expect, afterEach, vi } from 'vitest';
import WebSocket from 'ws';
import { makeTestApp, listen, wsClient, login, fakeClaude, seedProjects, until } from '../helpers.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import type { App } from '../../server/src/app.js';
import type { FakeClaude } from '../../server/src/adapters/fakes/fakeClaude.js';

let app: App | undefined;
const fakes: FakeClaude[] = [];
afterEach(async () => {
  for (const f of fakes.splice(0)) f.close();
  await app?.fastify.close();
  app = undefined;
});

describe('hub + channel + brain (Phase 2)', () => {
  it('fake channel client completes hello → message → reply → browser through the real hub', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    const port = await listen(app);
    const brain = await fakeClaude(port, { role: 'brain', session: 'brain' });
    fakes.push(brain);
    await until(() => app!.hub.isConnected('brain'));
    const browser = await wsClient(port, await login(app));
    browser.send({ type: 'user_text', text: "what's 2+2?", channel: 'voice' });
    const reply = await browser.next((m) => m.type === 'assistant_text' && !m.pending);
    expect(reply).toMatchObject({ text: "Fake brain answer to: what's 2+2?", speak: true, handled_by: 'brain' });
    expect(brain.messages).toHaveLength(1);
    expect(brain.messages[0]).toMatchObject({ kind: 'user', text: "what's 2+2?" });
    expect((await app.fastify.inject({ url: '/healthz' })).json().hub_clients).toBe(1);
    browser.close();
  });

  it('a wrong hub token is refused, and the attempt is logged', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    const warn = vi.spyOn(app.fastify.log, 'warn');
    const refused: unknown[] = [];
    app.hub.on('refused', (r) => refused.push(r));
    const port = await listen(app);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hub`, { headers: { authorization: 'Bearer wrong' } });
    const status = await new Promise<number>((res) => ws.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0)));
    expect(status).toBe(401);
    expect(refused).toEqual([expect.objectContaining({ reason: 'bad_token' })]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ hadToken: true }), expect.stringContaining('refused'));
    const none = new WebSocket(`ws://127.0.0.1:${port}/hub`);
    expect(await new Promise<number>((res) => none.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0)))).toBe(401);
    expect(app.hub.count()).toBe(0);
  });

  it('when the brain is not connected, JARVIS says so instead of hanging', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    await app.core.handleUserText('explain eigenvalues simply', 'text');
    expect(app.core.lastSpoken()).toMatch(/brain session isn't connected/);
  });

  it('brain tools run the same core code as the router', async () => {
    ({ app } = await makeTestApp({ hubBrain: true, resolveProject }));
    seedProjects(app);
    const port = await listen(app);
    const brain = await fakeClaude(port, { role: 'brain', session: 'brain' });
    fakes.push(brain);
    const list = (await brain.callTool('list_sessions', {})) as { projects: { name: string }[] };
    expect(list.projects.map((p) => p.name)).toEqual(['Retina.ai', 'SAT Dive']);
    expect(await brain.callTool('send_to_project', { project: 'the eye project', task: 'add tests' })).toMatchObject({ status: 'queued' });
    expect(await brain.callTool('send_to_project', { project: 'zebra', task: 'x' })).toEqual({ status: 'not_found' });
    expect(await brain.callTool('usage_status', {})).toMatchObject({ mode: 'normal', five_hour_pct: null });
    expect(await brain.callTool('project_status', { project: 'retina' })).toMatchObject({ project: 'Retina.ai', reports: [] });
    expect(await brain.callTool('send_to_project', { project: 'retina' })).toMatchObject({ ok: false });
    expect(await brain.callTool('nope', {})).toMatchObject({ ok: false, error: 'unknown tool nope' });
  });

  it('workers cannot call brain tools, and the brain cannot report', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    seedProjects(app);
    const port = await listen(app);
    const worker = await fakeClaude(port, { role: 'worker', session: 'retina' });
    fakes.push(worker);
    expect(await worker.callTool('send_to_project', { project: 'retina', task: 'x' })).toMatchObject({ ok: false });
    expect(await worker.callTool('reply', { msg_id: 'x', text: 'hi' })).toMatchObject({ ok: false });
    expect(await worker.callTool('report', { kind: 'progress', text: 'working' })).toEqual({ ok: true });
    const brain = await fakeClaude(port, { role: 'brain', session: 'brain' });
    fakes.push(brain);
    expect(await brain.callTool('report', { kind: 'progress', text: 'x' })).toMatchObject({ ok: false });
  });

  it('attached sessions show up with device and folder', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    const port = await listen(app);
    const att = await fakeClaude(port, { role: 'attached', session: 'mac', device: 'laptop', cwd: '/Users/a/code/site' });
    fakes.push(att);
    await until(() => app!.core.sessions().some((s) => s.kind === 'attached'));
    expect(app.core.sessions().find((s) => s.kind === 'attached')).toMatchObject({ id: 'att-laptop-1', label: 'laptop · /Users/a/code/site' });
  });
});
