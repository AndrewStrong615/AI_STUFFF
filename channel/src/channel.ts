import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { z } from 'zod';
import { HubClient } from './hub.js';
import { ROLE_INSTRUCTIONS } from './instructions.js';
import type { HubOut, Role } from './protocol.js';
import { listTools, TOOLS_BY_ROLE } from './tools.js';

/**
 * Claude Code → channel when a tool approval dialog opens. Method and fields checked against the channels
 * reference and the Claude Code 2.1.332 bundle (docs/VERIFY.md).
 */
export const PermissionRequestSchema = z.object({
  method: z.literal('notifications/claude/channel/permission_request'),
  params: z.object({
    request_id: z.string(),
    tool_name: z.string(),
    description: z.string(),
    input_preview: z.string().optional(),
  }),
});

export const ERR_TIMEOUT = 'JARVIS hub did not answer';
export const ERR_DISCONNECTED = 'JARVIS hub is not connected';

export interface ChannelConfig {
  role: Role;
  session: string;
  hubUrl: string;
  hubToken: string;
  device?: string;
  cwd?: string;
  /** How long a tool call waits for tool_result. Default 30 s. */
  toolTimeoutMs?: number;
  backoffMs?: { min: number; max: number };
  log?: (msg: string) => void;
}

export interface Channel { mcp: Server; hub: HubClient; close(): Promise<void> }

interface Pending { resolve: (r: CallToolResult) => void; timer: NodeJS.Timeout }

const text = (t: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

/** Builds the MCP server, connects it to `transport`, then opens the hub socket. */
export async function startChannel(cfg: ChannelConfig, transport: Transport): Promise<Channel> {
  const log = cfg.log ?? ((m: string) => process.stderr.write(`[jarvis-channel] ${m}\n`));
  const timeoutMs = cfg.toolTimeoutMs ?? 30_000;
  const tools = TOOLS_BY_ROLE[cfg.role];
  const pending = new Map<string, Pending>();
  // Approvals are urgent: hold them while the hub is down and send on reconnect.
  const heldPermissions: z.infer<typeof PermissionRequestSchema>['params'][] = [];

  const mcp = new Server(
    { name: 'jarvis', version: '1.0.0' },
    {
      capabilities: {
        experimental: { 'claude/channel': {}, 'claude/channel/permission': {} },
        tools: {},
      },
      instructions: ROLE_INSTRUCTIONS[cfg.role],
    },
  );

  const finish = (callId: string, r: CallToolResult) => {
    const p = pending.get(callId);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(callId);
    p.resolve(r);
  };

  const onHub = (m: HubOut) => {
    switch (m.type) {
      case 'message':
        // meta keys must be identifiers (letters, digits, _), or Claude Code drops them.
        void mcp.notification({ method: 'notifications/claude/channel', params: { content: m.text, meta: { kind: m.kind, msg_id: m.id } } })
          .catch((e: Error) => log(`could not deliver message ${m.id}: ${e.message}`));
        break;
      case 'verdict':
        void mcp.notification({ method: 'notifications/claude/channel/permission', params: { request_id: m.request_id, behavior: m.behavior } })
          .catch((e: Error) => log(`could not deliver verdict ${m.request_id}: ${e.message}`));
        break;
      case 'tool_result':
        finish(m.call_id, text(JSON.stringify(m.result ?? null)));
        break;
    }
  };

  const hub = new HubClient({
    url: cfg.hubUrl,
    token: cfg.hubToken,
    hello: { role: cfg.role, session: cfg.session, ...(cfg.device ? { device: cfg.device } : {}), cwd: cfg.cwd ?? process.cwd() },
    onMessage: onHub,
    onOpen: () => {
      while (heldPermissions.length) hub.send({ type: 'permission_request', ...heldPermissions.shift()! });
    },
    // A call in flight when the socket drops will never get its result.
    onClose: () => { for (const id of [...pending.keys()]) finish(id, text(ERR_DISCONNECTED, true)); },
    log,
    ...(cfg.backoffMs ? { backoffMs: cfg.backoffMs } : {}),
  });

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools(cfg.role) }));

  mcp.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
    const { name, arguments: rawArgs } = req.params;
    const def = tools[name];
    if (!def) return text(`Unknown tool: ${name}`, true);
    const parsed = def.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) return text(`Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}`, true);
    if (!hub.connected) return text(ERR_DISCONNECTED, true);
    const callId = randomUUID();
    return new Promise<CallToolResult>((resolve) => {
      const timer = setTimeout(() => finish(callId, text(ERR_TIMEOUT, true)), timeoutMs);
      pending.set(callId, { resolve, timer });
      if (!hub.send({ type: 'tool_call', name, args: parsed.data as Record<string, unknown>, call_id: callId })) {
        finish(callId, text(ERR_DISCONNECTED, true));
      }
    });
  });

  mcp.setNotificationHandler(PermissionRequestSchema, ({ params }) => {
    const p = { request_id: params.request_id, tool_name: params.tool_name, description: params.description,
      ...(params.input_preview !== undefined ? { input_preview: params.input_preview } : {}) };
    if (!hub.send({ type: 'permission_request', ...p })) {
      log(`hub down, holding permission request ${p.request_id}`);
      heldPermissions.push(p);
    }
  });

  await mcp.connect(transport);
  hub.start();

  return {
    mcp,
    hub,
    async close() {
      hub.close();
      for (const id of [...pending.keys()]) finish(id, text(ERR_DISCONNECTED, true));
      await mcp.close();
    },
  };
}
