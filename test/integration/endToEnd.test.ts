import { describe, it, expect, afterEach } from 'vitest';
import { makeTestApp, listen, wsClient, login, until } from '../helpers.js';
import { realChannel } from '../realChannel.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  await app?.fastify.close();
  app = undefined;
});

describe('browser → hub → real jarvis-channel → Claude Code (in-process)', () => {
  it('brain round trip: <channel> notification in, reply tool out, shown in the browser', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    const port = await listen(app);
    const brain = await realChannel(port, 'brain', 'brain');
    closers.push(brain.close);
    await until(() => app!.hub.isConnected('brain'));
    const tools = await brain.client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      'add_project', 'answer_approval', 'list_sessions', 'message_cloud_session', 'project_status', 'reply',
      'send_to_project', 'start_cloud_task', 'stop_project', 'usage_status',
    ]);
    const browser = await wsClient(port, await login(app));
    browser.send({ type: 'user_text', text: "what's 2+2?", channel: 'text' });
    await until(() => brain.notes.some((n) => n.method === 'notifications/claude/channel'));
    const note = brain.notes.find((n) => n.method === 'notifications/claude/channel')!;
    expect(note.params).toMatchObject({ content: "what's 2+2?", meta: { kind: 'user' } });
    const msgId = (note.params!.meta as { msg_id: string }).msg_id;
    expect(await brain.call('reply', { msg_id: msgId, text: 'Four.' })).toEqual({ ok: true });
    expect(await browser.next((m) => m.type === 'assistant_text' && m.text === 'Four.')).toMatchObject({ handled_by: 'brain' });
    browser.close();
  });

  it('a channel with the wrong token never connects', async () => {
    ({ app } = await makeTestApp({ hubBrain: true }));
    const port = await listen(app);
    const bad = await realChannel(port, 'brain', 'brain', 'wrong-token');
    closers.push(bad.close);
    await new Promise((r) => setTimeout(r, 150));
    expect(app.hub.count()).toBe(0);
  });
});
