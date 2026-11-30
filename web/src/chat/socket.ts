import type { BrowserIn, BrowserOut } from '../protocol';
import { parseServerMessage } from './store';

/** Same-origin /ws URL, wss when the page is https. */
export function wsUrl(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
}

/** Reconnect delay: 0.5 s doubling to a 15 s cap, with up to 20% jitter. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(15_000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.8 + 0.2 * random()));
}

interface WsLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface SocketHandlers {
  onMessage(msg: BrowserOut): void;
  /** reconnected is true for every open after the first. */
  onOpen(reconnected: boolean): void;
  onDown(): void;
}

export interface SocketOptions {
  url: string;
  create?: (url: string) => WsLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/** A /ws connection that reconnects with backoff until close() is called. */
export class JarvisSocket {
  private ws: WsLike | null = null;
  private attempt = 0;
  private opened = false;
  private closed = false;
  private timer: unknown = null;
  private readonly create: (url: string) => WsLike;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(private readonly opts: SocketOptions, private readonly h: SocketHandlers) {
    this.create = opts.create ?? ((u) => new WebSocket(u) as unknown as WsLike);
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    const ws = this.create(this.opts.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      const re = this.opened;
      this.opened = true;
      this.h.onOpen(re);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = parseServerMessage(ev.data);
      if (msg) this.h.onMessage(msg);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      this.h.onDown();
      this.timer = this.setTimer(() => { this.timer = null; this.connect(); }, backoffMs(this.attempt++));
    };
  }

  /** Returns false if the socket is not open (the message is not queued). */
  send(msg: BrowserIn): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  close() {
    this.closed = true;
    if (this.timer !== null) this.clearTimer(this.timer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
