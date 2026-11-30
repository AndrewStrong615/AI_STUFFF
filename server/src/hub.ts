import { EventEmitter } from 'node:events';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { HubIn, type HubOut } from './protocol.js';

export type HubRole = 'brain' | 'worker' | 'attached';

export interface HubClient {
  sessionId: string;
  role: HubRole;
  session: string;
  device?: string;
  cwd?: string;
  ws: WebSocket;
}

export interface ToolContext { sessionId: string; role: HubRole }
export type ToolHandler = (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown> | unknown;

export interface HubEvents {
  connected: [HubClient];
  disconnected: [HubClient];
  permission_request: [{ sessionId: string; request_id: string; tool_name: string; description: string; input_preview?: string }];
  refused: [{ ip: string; reason: string }];
}

export interface HubOptions {
  token: string;
  /** Device tokens for attached laptops (Phase 6). Returns the device name when valid. */
  deviceToken?: (token: string) => string | null;
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** /hub: jarvis-channel <-> server (Section 9). Token auth; only localhost and the tailnet can reach it. */
export class Hub extends EventEmitter<HubEvents> {
  readonly wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  private readonly clients = new Map<string, HubClient>();
  private readonly tools = new Map<string, ToolHandler>();
  private attachedCounter = new Map<string, number>();

  constructor(private readonly opts: HubOptions) {
    super();
  }

  registerTool(name: string, h: ToolHandler): void {
    this.tools.set(name, h);
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    let device: string | null = null;
    const isHub = this.opts.token !== '' && token !== '' && safeEqual(token, this.opts.token);
    if (!isHub) device = token ? (this.opts.deviceToken?.(token) ?? null) : null;
    if (!isHub && !device) {
      this.opts.log?.warn({ ip, hadToken: token !== '' }, 'hub: refused a connection with a wrong or missing token');
      this.emit('refused', { ip, reason: token ? 'bad_token' : 'missing_token' });
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, device));
  }

  private onConnection(ws: WebSocket, device: string | null): void {
    let client: HubClient | undefined;
    const helloTimer = setTimeout(() => { if (!client) ws.close(4001, 'hello expected'); }, 10_000);
    ws.on('message', (raw) => {
      let msg: HubIn;
      try {
        msg = HubIn.parse(JSON.parse(raw.toString()));
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        clearTimeout(helloTimer);
        // Device tokens may only attach; they can never pose as the brain or a box worker.
        if (device && msg.role !== 'attached') {
          ws.close(4003, 'device tokens can only attach');
          return;
        }
        const sessionId = this.sessionIdFor(msg.role, msg.session, device ?? msg.device);
        const prev = this.clients.get(sessionId);
        if (prev && prev.ws !== ws) prev.ws.close(4000, 'replaced');
        client = { sessionId, role: msg.role, session: msg.session, device: device ?? msg.device, cwd: msg.cwd, ws };
        this.clients.set(sessionId, client);
        this.opts.log?.info({ sessionId, role: msg.role }, 'hub: channel connected');
        this.emit('connected', client);
        return;
      }
      if (!client) return;
      if (msg.type === 'tool_call') void this.onToolCall(client, msg.name, msg.args, msg.call_id);
      else if (msg.type === 'permission_request') {
        this.emit('permission_request', {
          sessionId: client.sessionId, request_id: msg.request_id, tool_name: msg.tool_name,
          description: msg.description, input_preview: msg.input_preview,
        });
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (client && this.clients.get(client.sessionId) === client) {
        this.clients.delete(client.sessionId);
        this.emit('disconnected', client);
      }
    });
  }

  private sessionIdFor(role: HubRole, session: string, device?: string): string {
    if (role === 'brain') return 'brain';
    if (role === 'worker') return `jw-${session}`;
    const dev = (device ?? 'laptop').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const key = `${dev}:${session}`;
    if (!this.attachedCounter.has(key)) this.attachedCounter.set(key, this.attachedCounter.size + 1);
    return `att-${dev}-${this.attachedCounter.get(key)}`;
  }

  private async onToolCall(c: HubClient, name: string, args: Record<string, unknown>, callId: string): Promise<void> {
    const h = this.tools.get(name);
    let result: unknown;
    if (!h) result = { ok: false, error: `unknown tool ${name}` };
    else {
      try {
        result = await h(args, { sessionId: c.sessionId, role: c.role });
      } catch (err) {
        result = { ok: false, error: (err as Error).message };
      }
    }
    this.sendTo(c.sessionId, { type: 'tool_result', call_id: callId, result });
  }

  /** Pushes one message into a session. Returns false if its channel isn't connected (delivery is never confirmed). */
  sendMessage(sessionId: string, m: { id: string; kind: string; text: string }): boolean {
    return this.sendTo(sessionId, { type: 'message', ...m });
  }

  verdict(sessionId: string, requestId: string, behavior: 'allow' | 'deny'): boolean {
    return this.sendTo(sessionId, { type: 'verdict', request_id: requestId, behavior });
  }

  private sendTo(sessionId: string, m: HubOut): boolean {
    const c = this.clients.get(sessionId);
    if (!c || c.ws.readyState !== c.ws.OPEN) return false;
    c.ws.send(JSON.stringify(m));
    return true;
  }

  isConnected(sessionId: string): boolean {
    return this.clients.has(sessionId);
  }
  client(sessionId: string): HubClient | undefined {
    return this.clients.get(sessionId);
  }
  count(): number {
    return this.clients.size;
  }
  list(): HubClient[] {
    return [...this.clients.values()];
  }
  close(): void {
    for (const c of this.clients.values()) c.ws.terminate();
    this.wss.close();
  }
}
