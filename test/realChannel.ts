import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { startChannel, type Channel } from '../channel/src/channel.js';
import type { Role } from '../channel/src/protocol.js';

export type Note = { method: string; params?: Record<string, unknown> };

/**
 * The real jarvis-channel, with an in-process MCP client standing in for Claude Code,
 * connected to the real hub. Zero Claude usage.
 */
export async function realChannel(port: number, role: Role, session: string, token = 'hubtoken') {
  const notes: Note[] = [];
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const channel: Channel = await startChannel(
    { role, session, hubUrl: `ws://127.0.0.1:${port}/hub`, hubToken: token, cwd: '/fake', log: () => {}, backoffMs: { min: 20, max: 100 } },
    serverT,
  );
  const client = new Client({ name: 'fake-claude-code', version: '0' });
  client.fallbackNotificationHandler = async (n) => { notes.push({ method: n.method, params: n.params as Note['params'] }); };
  await client.connect(clientT);
  return {
    channel, client, notes,
    call: async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
      const t = (r.content[0] as { text: string }).text;
      try { return JSON.parse(t) as unknown; } catch { return t; }
    },
    permission: (p: { request_id: string; tool_name: string; description: string; input_preview?: string }) =>
      client.notification({ method: 'notifications/claude/channel/permission_request', params: p }),
    close: async () => { await client.close(); await channel.close(); },
  };
}
