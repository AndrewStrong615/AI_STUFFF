import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { BrowserIn, type BrowserOut } from './protocol.js';
import type { Core } from './core.js';

/** /ws: browser <-> server (Section 9). Auth is checked by the caller at upgrade time. */
export class BrowserSockets {
  readonly wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private readonly clients = new Set<WebSocket>();
  /** ms timestamp of the last moment any browser was connected (Section 8 step 5). */
  lastConnectedAt = 0;

  constructor(private readonly core: Core, private readonly now: () => number = Date.now) {
    const bus = core.bus;
    bus.on('assistant_text', (m) => this.broadcast({ type: 'assistant_text', ...m }));
    bus.on('update', (u) => this.broadcast({ type: 'update', ...u, speak: (u as { speak?: boolean }).speak ?? false }));
    bus.on('usage', (u) => this.broadcast({ type: 'usage', ...u }));
    bus.on('state', () => this.broadcastState());
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
  }

  count(): number {
    return this.clients.size;
  }

  /** True when a browser is connected now or was within `ms`. */
  browserSeenWithin(ms: number): boolean {
    return this.clients.size > 0 || this.now() - this.lastConnectedAt < ms;
  }

  private onConnection(ws: WebSocket): void {
    this.clients.add(ws);
    this.lastConnectedAt = this.now();
    ws.on('close', () => {
      this.clients.delete(ws);
      this.lastConnectedAt = this.now();
    });
    ws.on('message', (raw) => void this.onMessage(ws, raw.toString()));
    this.send(ws, this.stateMessage());
    const u = this.core.usage();
    this.send(ws, { type: 'usage', five_hour_pct: u.five_hour_pct, seven_day_pct: u.seven_day_pct, mode: u.mode });
  }

  private async onMessage(ws: WebSocket, raw: string): Promise<void> {
    let msg: BrowserIn;
    try {
      msg = BrowserIn.parse(JSON.parse(raw));
    } catch {
      this.send(ws, { type: 'assistant_text', text: 'I could not read that message.', speak: false, handled_by: 'router' });
      return;
    }
    try {
      if (msg.type === 'user_text') await this.core.handleUserText(msg.text, msg.channel);
      else if (msg.type === 'approve') await this.core.answerApproval(msg.request_id, msg.decision);
      // stop_speaking is handled in the browser; nothing to do server-side.
    } catch (err) {
      this.send(ws, { type: 'assistant_text', text: `Something went wrong: ${(err as Error).message}`, speak: false, handled_by: 'router' });
    }
  }

  stateMessage(): BrowserOut {
    return { type: 'state', sessions: this.core.sessions(), approvals: this.core.pendingApprovals() };
  }
  broadcastState(): void {
    this.broadcast(this.stateMessage());
  }
  broadcast(m: BrowserOut): void {
    for (const c of this.clients) this.send(c, m);
  }
  private send(ws: WebSocket, m: BrowserOut): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  }
  close(): void {
    for (const c of this.clients) c.terminate();
    this.wss.close();
  }
}
