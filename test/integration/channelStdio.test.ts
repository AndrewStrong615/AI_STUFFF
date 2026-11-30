import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FakeHub } from '../channelHelpers.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const entry = fileURLToPath(new URL('../../channel/src/index.ts', import.meta.url));
const tsx = fileURLToPath(new URL('../../node_modules/.bin/tsx', import.meta.url));
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => !k.startsWith('JARVIS_') && v !== undefined)) as Record<string, string>;

let hub: FakeHub | undefined;
let client: Client | undefined;
afterEach(async () => { await client?.close(); await hub?.close(); client = hub = undefined; });

describe('jarvis-channel process (stdio)', () => {
  it('exits 1 with a stderr message when env is missing', () => {
    const r = spawnSync(tsx, [entry], { cwd: root, env: { ...cleanEnv(), JARVIS_ROLE: 'worker' }, encoding: 'utf8', timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('missing JARVIS_HUB_URL, JARVIS_HUB_TOKEN');
  });

  it('runs as a stdio MCP server and relays a message from the hub', async () => {
    hub = await FakeHub.start();
    const conn = hub.connection(20_000);
    const transport = new StdioClientTransport({ command: tsx, args: [entry], cwd: root, stderr: 'pipe',
      env: { ...cleanEnv(), JARVIS_ROLE: 'worker', JARVIS_SESSION: 'retina', JARVIS_HUB_URL: hub.url, JARVIS_HUB_TOKEN: 'sekret' } });
    client = new Client({ name: 'fake-claude-code', version: '0' });
    const notes: unknown[] = [];
    client.fallbackNotificationHandler = async (n) => { notes.push(n); };
    await client.connect(transport);
    await conn;
    expect(await hub.next((m) => m.type === 'hello')).toMatchObject({ role: 'worker', session: 'retina', cwd: root.replace(/\/$/, '') });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['report']);
    hub.send({ type: 'message', id: 'm1', kind: 'task', text: 'hi' });
    await new Promise<void>((r) => { const t = setInterval(() => { if (notes.length) { clearInterval(t); r(); } }, 10); });
    expect(notes[0]).toMatchObject({ method: 'notifications/claude/channel', params: { content: 'hi', meta: { kind: 'task', msg_id: 'm1' } } });
  }, 30_000);
});
