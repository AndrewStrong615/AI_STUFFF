import WebSocket from 'ws';
import { HubOut, type HubIn, type Role } from './protocol.js';

export interface HubOptions {
  url: string;
  token: string;
  hello: { role: Role; session: string; device?: string; cwd?: string };
  onMessage: (m: HubOut) => void;
  onOpen?: () => void;
  onClose?: () => void;
  log?: (msg: string) => void;
  /** Reconnect backoff, doubled after each failure (Section 7.1: 1 s → 30 s). */
  backoffMs?: { min: number; max: number };
}

/**
 * The channel's only link to the outside: one outbound WebSocket to the hub, authenticated with the hub token.
 * The channel opens no listening port, so nothing but the hub can reach it (Section 7.1).
 */
export class HubClient {
  private ws: WebSocket | null = null;
  private delay: number;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly min: number;
  private readonly max: number;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: HubOptions) {
    this.min = opts.backoffMs?.min ?? 1000;
    this.max = opts.backoffMs?.max ?? 30_000;
    this.delay = this.min;
    this.log = opts.log ?? ((m) => process.stderr.write(`[jarvis-channel] ${m}\n`));
  }

  get connected(): boolean { return this.ws?.readyState === WebSocket.OPEN; }

  start(): void { this.closed = false; this.connect(); }

  send(m: HubIn): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); }
  }

  private connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.opts.url, { headers: { Authorization: `Bearer ${this.opts.token}` } });
    this.ws = ws;
    ws.on('open', () => {
      this.delay = this.min;
      this.log(`connected to hub ${this.opts.url}`);
      ws.send(JSON.stringify({ type: 'hello', ...this.opts.hello } satisfies HubIn));
      this.opts.onOpen?.();
    });
    ws.on('message', (data) => {
      let parsed: unknown;
      try { parsed = JSON.parse(data.toString()); } catch { this.log('ignored non-JSON hub frame'); return; }
      const r = HubOut.safeParse(parsed);
      if (!r.success) { this.log('ignored malformed hub message'); return; }
      this.opts.onMessage(r.data);
    });
    ws.on('error', (err) => this.log(`hub socket error: ${err.message}`));
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.opts.onClose?.();
      if (this.closed) return;
      const wait = this.delay;
      this.delay = Math.min(this.delay * 2, this.max);
      this.log(`hub disconnected, reconnecting in ${wait} ms`);
      this.timer = setTimeout(() => { this.timer = null; this.connect(); }, wait);
    });
  }
}
