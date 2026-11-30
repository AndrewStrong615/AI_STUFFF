import { describe, it, expect, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { startChannel, ERR_DISCONNECTED, ERR_TIMEOUT, type Channel, type ChannelConfig } from '../../channel/src/channel.js';
import type { Role } from '../../channel/src/protocol.js';
import { FakeHub, waitFor } from '../channelHelpers.js';

type Note = { method: string; params?: Record<string, unknown> };

let hub: FakeHub | undefined;
let channel: Channel | undefined;
let client: Client | undefined;
afterEach(async () => {
  await client?.close(); await channel?.close(); await hub?.close();
  client = channel = hub = undefined;
});

/** Channel wired to an in-process MCP client (standing in for Claude Code) and a FakeHub. */
async function setup(role: Role, over: Partial<ChannelConfig> = {}) {
  hub ??= await FakeHub.start();
  const notes: Note[] = [];
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const conn = hub.connection();
  channel = await startChannel({
    role, session: role === 'brain' ? 'brain' : 'retina', hubUrl: hub.url, hubToken: 'sekret', cwd: '/projects/retina',
    log: () => {}, backoffMs: { min: 20, max: 100 }, ...over,
  }, serverT);
  client = new Client({ name: 'fake-claude-code', version: '0' });
  client.fallbackNotificationHandler = async (n) => { notes.push({ method: n.method, params: n.params as Note['params'] }); };
  await client.connect(clientT);
  await conn;
  await hub.next((m) => m.type === 'hello');
  return { notes, c: client };
}

const textOf = (r: unknown) => ((r as CallToolResult).content[0] as { text: string }).text;

describe('jarvis-channel ↔ hub', () => {
  it('sends the token header and hello on connect', async () => {
    hub = await FakeHub.start();
    const conn = hub.connection();
    const [, serverT] = InMemoryTransport.createLinkedPair();
    channel = await startChannel({ role: 'attached', session: 'laptop:retina', device: 'laptop', hubUrl: hub.url,
      hubToken: 'sekret', cwd: '/home/a/retina', log: () => {} }, serverT);
    await conn;
    expect(hub.headers[0]!.authorization).toBe('Bearer sekret');
    expect(await hub.next((m) => m.type === 'hello'))
      .toEqual({ type: 'hello', role: 'attached', session: 'laptop:retina', device: 'laptop', cwd: '/home/a/retina' });
  });

  it('declares the channel capabilities, server name and role instructions', async () => {
    const { c } = await setup('worker');
    expect(c.getServerVersion()).toEqual({ name: 'jarvis', version: '1.0.0' });
    expect(c.getServerCapabilities()).toMatchObject({
      experimental: { 'claude/channel': {}, 'claude/channel/permission': {} }, tools: {},
    });
    expect(c.getInstructions()).toContain('report(kind="started")');
  });

  it('lists tools by role over MCP', async () => {
    const w = await setup('worker');
    expect((await w.c.listTools()).tools.map((t) => t.name)).toEqual(['report']);
    await client!.close(); await channel!.close();
    const b = await setup('brain');
    expect((await b.c.listTools()).tools).toHaveLength(10);
  });

  it('turns a hub message into a channel notification', async () => {
    const { notes } = await setup('worker');
    hub!.send({ type: 'message', id: 'm42', kind: 'task', text: 'Fix the login bug' });
    await waitFor(() => notes.length > 0);
    expect(notes[0]).toEqual({ method: 'notifications/claude/channel', params: { content: 'Fix the login bug', meta: { kind: 'task', msg_id: 'm42' } } });
  });

  it('ignores malformed hub frames', async () => {
    const { notes } = await setup('worker');
    hub!.last.send('not json');
    hub!.send({ type: 'message', id: 'm1' });
    hub!.send({ type: 'verdict', request_id: 'abcde', behavior: 'maybe' });
    hub!.send({ type: 'message', id: 'm2', kind: 'task', text: 'ok' });
    await waitFor(() => notes.length > 0);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.params).toMatchObject({ meta: { msg_id: 'm2' } });
  });

  it('relays permission requests to the hub and verdicts back to Claude Code', async () => {
    const { notes, c } = await setup('worker');
    await c.notification({ method: 'notifications/claude/channel/permission_request',
      params: { request_id: 'abcde', tool_name: 'Bash', description: 'Install deps', input_preview: '{"command":"npm i"}' } } as never);
    expect(await hub!.next((m) => m.type === 'permission_request')).toEqual({
      type: 'permission_request', request_id: 'abcde', tool_name: 'Bash', description: 'Install deps', input_preview: '{"command":"npm i"}',
    });
    hub!.send({ type: 'verdict', request_id: 'abcde', behavior: 'allow' });
    await waitFor(() => notes.length > 0);
    expect(notes[0]).toEqual({ method: 'notifications/claude/channel/permission', params: { request_id: 'abcde', behavior: 'allow' } });
  });

  it('holds a permission request while the hub is down and sends it on reconnect', async () => {
    const { c } = await setup('worker');
    const port = hub!.port;
    await hub!.close();
    await waitFor(() => !channel!.hub.connected);
    await c.notification({ method: 'notifications/claude/channel/permission_request',
      params: { request_id: 'qwert', tool_name: 'Write', description: 'Write a file', input_preview: '{}' } } as never);
    hub = await FakeHub.start(port);
    expect(await hub.next((m) => m.type === 'hello')).toMatchObject({ role: 'worker', session: 'retina' });
    expect(await hub.next((m) => m.type === 'permission_request')).toMatchObject({ request_id: 'qwert' });
  });

  it('round-trips a tool call through the hub', async () => {
    const { c } = await setup('brain');
    hub!.onToolCall = (m, ws) => ws.send(JSON.stringify({ type: 'tool_result', call_id: m.call_id, result: { status: 'sent', echo: m } }));
    const r = await c.callTool({ name: 'send_to_project', arguments: { project: 'retina', task: 'Add dark mode' } });
    expect(r.isError).toBeFalsy();
    const body = JSON.parse(textOf(r));
    expect(body.status).toBe('sent');
    expect(body.echo).toMatchObject({ type: 'tool_call', name: 'send_to_project', args: { project: 'retina', task: 'Add dark mode' } });
    expect(typeof body.echo.call_id).toBe('string');
  });

  it('worker report reaches the hub as a tool_call', async () => {
    const { c } = await setup('worker');
    hub!.onToolCall = (m, ws) => ws.send(JSON.stringify({ type: 'tool_result', call_id: m.call_id, result: { ok: true } }));
    const r = await c.callTool({ name: 'report', arguments: { kind: 'done', text: 'Done.', branch: 'jarvis/x' } });
    expect(textOf(r)).toBe('{"ok":true}');
  });

  it('rejects bad arguments and unknown tools without asking the hub', async () => {
    const { c } = await setup('brain');
    const bad = await c.callTool({ name: 'answer_approval', arguments: { approval_id: 'a', decision: 'maybe' } });
    expect(bad.isError).toBe(true);
    const unknown = await c.callTool({ name: 'report', arguments: { kind: 'done', text: 'x' } });
    expect(unknown.isError).toBe(true);
    expect(hub!.received.filter((m) => m.type === 'tool_call')).toHaveLength(0);
  });

  it('times out when the hub does not answer', async () => {
    const { c } = await setup('brain', { toolTimeoutMs: 100 });
    const r = await c.callTool({ name: 'usage_status', arguments: {} });
    expect(r).toMatchObject({ isError: true });
    expect(textOf(r)).toBe(ERR_TIMEOUT);
  });

  it('errors when the hub is not connected, and when it drops mid-call', async () => {
    const { c } = await setup('brain', { backoffMs: { min: 60_000, max: 60_000 } });
    const inflight = c.callTool({ name: 'list_sessions', arguments: {} });
    await hub!.next((m) => m.type === 'tool_call');
    hub!.last.terminate();
    expect(textOf(await inflight)).toBe(ERR_DISCONNECTED);
    await waitFor(() => !channel!.hub.connected);
    const r = await c.callTool({ name: 'list_sessions', arguments: {} });
    expect(r).toMatchObject({ isError: true });
    expect(textOf(r)).toBe(ERR_DISCONNECTED);
  });

  it('reconnects with backoff after the hub drops', async () => {
    await setup('worker');
    const again = hub!.connection();
    hub!.last.terminate();
    await again;
    expect(await hub!.next((m) => m.type === 'hello')).toMatchObject({ role: 'worker', session: 'retina' });
    expect(hub!.headers).toHaveLength(2);
  });
});
