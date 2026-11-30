import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A tiny stand-in hub: records the auth header and every frame each channel sends. */
export class FakeHub {
  readonly wss: WebSocketServer;
  readonly sockets: WebSocket[] = [];
  readonly headers: IncomingMessage['headers'][] = [];
  readonly received: Record<string, unknown>[] = [];
  private waiters: { pred: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }[] = [];
  private connWaiters: ((ws: WebSocket) => void)[] = [];
  /** Optional auto-responder for tool_call frames. */
  onToolCall?: (m: { name: string; args: Record<string, unknown>; call_id: string }, ws: WebSocket) => void;

  private constructor(wss: WebSocketServer) {
    this.wss = wss;
    wss.on('connection', (ws, req) => {
      this.sockets.push(ws);
      this.headers.push(req.headers);
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString()) as Record<string, unknown>;
        this.received.push(m);
        if (m.type === 'tool_call' && this.onToolCall) this.onToolCall(m as never, ws);
        for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(m); }
      });
      for (const w of this.connWaiters.splice(0)) w(ws);
    });
  }

  static async start(port = 0): Promise<FakeHub> {
    const wss = new WebSocketServer({ port, host: '127.0.0.1' });
    await new Promise<void>((r) => wss.once('listening', () => r()));
    return new FakeHub(wss);
  }

  get port(): number { return (this.wss.address() as AddressInfo).port; }
  get url(): string { return `ws://127.0.0.1:${this.port}/hub`; }
  get last(): WebSocket { const s = this.sockets.at(-1); if (!s) throw new Error('no channel connected'); return s; }

  send(m: unknown, ws: WebSocket = this.last): void { ws.send(JSON.stringify(m)); }

  next(pred: (m: Record<string, unknown>) => boolean, timeoutMs = 5000): Promise<Record<string, unknown>> {
    const seen = this.received.find(pred);
    if (seen) { this.received.splice(this.received.indexOf(seen), 1); return Promise.resolve(seen); }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('FakeHub.next timed out')), timeoutMs);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(t); this.received.splice(this.received.indexOf(m), 1); resolve(m); } });
    });
  }

  connection(timeoutMs = 5000): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no connection')), timeoutMs);
      this.connWaiters.push((ws) => { clearTimeout(t); resolve(ws); });
    });
  }

  async close(): Promise<void> {
    for (const s of this.wss.clients) s.terminate();
    await new Promise<void>((r) => this.wss.close(() => r()));
  }
}

export function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 10);
    };
    tick();
  });
}
