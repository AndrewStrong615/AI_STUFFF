import { describe, it, expect, afterEach } from 'vitest';
import { makeTestApp, listen, wsClient, login, seedProjects } from '../helpers.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
afterEach(async () => { await app?.fastify.close(); app = undefined; });

describe('text chat and brain path (R5)', () => {
  it('unmatched text reaches the fake brain, and its reply shows in the chat', async () => {
    const t = await makeTestApp();
    app = t.app;
    const port = await listen(app);
    const c = await wsClient(port, await login(app));
    c.send({ type: 'user_text', text: 'explain eigenvalues simply', channel: 'text' });
    const pending = await c.next((m) => m.type === 'assistant_text' && m.pending === true);
    expect(pending.handled_by).toBe('brain');
    const reply = await c.next((m) => m.type === 'assistant_text' && !m.pending);
    expect(reply).toMatchObject({ text: 'Fake brain answer to: explain eigenvalues simply', speak: false, handled_by: 'brain' });
    expect(t.brain.calls).toBe(1);
    const hist = await app.fastify.inject({ method: 'GET', url: '/api/messages?limit=50', headers: { cookie: await login(app) } });
    const msgs = hist.json().messages as { role: string; handled_by: string; content: string }[];
    expect(msgs.map((m) => [m.role, m.handled_by])).toEqual([['user', 'brain'], ['assistant', 'brain']]);
    c.close();
  });

  it('voice and text share one memory: the brain gets recent typed exchanges as context', async () => {
    const t = await makeTestApp();
    app = t.app;
    await app.core.handleUserText('my favourite colour is teal', 'text');
    await new Promise((r) => setImmediate(r));
    await app.core.handleUserText('what did I just type?', 'voice');
    const req = t.brain.requests[1]!;
    expect(req.context.map((c) => c.content)).toContain('my favourite colour is teal');
    expect(req.text).toBe('what did I just type?');
  });

  it('the brain gets at most the last 6 exchanges', async () => {
    const t = await makeTestApp();
    app = t.app;
    for (let i = 0; i < 10; i++) {
      await app.core.handleUserText(`message ${i}`, 'text');
      await new Promise((r) => setImmediate(r));
    }
    expect(t.brain.requests.at(-1)!.context.length).toBe(12);
  });

  it('voice replies are spoken, text replies are not', async () => {
    const t = await makeTestApp();
    app = t.app;
    const port = await listen(app);
    const c = await wsClient(port, await login(app));
    c.send({ type: 'user_text', text: 'repeat', channel: 'voice' });
    const r = await c.next((m) => m.type === 'assistant_text');
    expect(r).toMatchObject({ speak: true, handled_by: 'router' });
    c.close();
  });

  it('router intents never call the brain (R10, R21)', async () => {
    const t = await makeTestApp();
    app = t.app;
    seedProjects(app);
    for (const text of ["what's running", "what's retina doing", 'tell retina to add tests', 'stop retina', 'yes', 'no', 'repeat', 'how much usage do i have']) {
      await app.core.handleUserText(text, 'text');
    }
    expect(t.brain.calls).toBe(0);
    expect(app.core.brainCalls).toBe(0);
  });

  it('a matched intent with an unknown project passes the whole message to the brain', async () => {
    const t = await makeTestApp();
    app = t.app;
    seedProjects(app);
    await app.core.handleUserText('tell zebra to add tests', 'text');
    expect(t.brain.calls).toBe(1);
    expect(t.brain.requests[0]!.text).toBe('tell zebra to add tests');
  });
});
