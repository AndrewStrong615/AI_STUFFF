/**
 * Section 8 "ntfy push": POST updates to https://ntfy.sh/<NTFY_TOPIC> when nobody is looking.
 * Anyone who knows the topic can read it, so bodies never carry code, file contents or tokens,
 * and the topic itself is never logged.
 */
import { PRIORITY, PUSHED, isKind, pushText } from './templates.js';

export interface PushableUpdate {
  kind: string;
  priority: string;
  session_id: string | null;
  project: string;
  slug: string | null;
  say: string;
}

export interface NtfyOptions {
  topic: string;
  /** Default https://ntfy.sh */
  baseUrl?: string;
  /** e.g. https://jarvis.<tailnet>.ts.net */
  publicUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
  log?: { warn(o: object, m: string): void };
}

/** Step 5: push only when no browser has been connected for this long. */
export const AWAY_MS = 60_000;
export const MAX_BODY = 300;

/**
 * RFC 2047 encoded-word for a header value with non-ASCII characters. ntfy documents this:
 * "you may also encode any header (including the title) as RFC 2047, e.g. =?UTF-8?B?8J+HqfCfh6o=?=".
 * Plain ASCII passes through unchanged. Without this, fetch sends "·" as a Latin-1 byte, not UTF-8.
 */
export function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function clip(s: string): string {
  return s.length > MAX_BODY ? `${s.slice(0, MAX_BODY - 3)}...` : s;
}

export class Ntfy {
  private readonly topic: string;
  private readonly baseUrl: string;
  private readonly publicUrl: string;
  private readonly fetch: typeof fetch;
  private readonly log?: { warn(o: object, m: string): void };

  constructor(o: NtfyOptions) {
    this.topic = o.topic.trim();
    this.baseUrl = (o.baseUrl ?? 'https://ntfy.sh').replace(/\/+$/, '');
    this.publicUrl = o.publicUrl.replace(/\/+$/, '');
    this.fetch = o.fetch ?? globalThis.fetch;
    this.log = o.log;
  }

  get enabled(): boolean {
    return this.topic.length > 0;
  }

  /** Link that opens JARVIS, on the project when there is one. */
  clickUrl(slug: string | null): string {
    return slug ? `${this.publicUrl}/?project=${encodeURIComponent(slug)}` : `${this.publicUrl}/`;
  }

  /** Section 8 step 5: POST only when PUSHED[kind] and no browser has been connected for 60 s. Returns true if sent. */
  async maybePush(u: PushableUpdate, browserSeenWithin: (ms: number) => boolean): Promise<boolean> {
    if (!this.enabled) return false;
    if (!isKind(u.kind) || !PUSHED[u.kind]) return false;
    if (browserSeenWithin(AWAY_MS)) return false;
    const urgent = u.priority === 'urgent' || PRIORITY[u.kind] === 'urgent';
    return this.push({
      title: `JARVIS · ${u.project}`,
      body: pushText(u.kind, u.project, u.say),
      priority: urgent ? 'high' : 'default',
      click: this.clickUrl(u.slug),
    });
  }

  /** Unconditional push (used for the 07:00 overnight summary, the 21:00 daily report, and SSH-confirm alerts). */
  async push(p: { title: string; body: string; priority?: 'high' | 'default'; click?: string }): Promise<boolean> {
    if (!this.enabled) return false;
    const headers: Record<string, string> = {
      Title: encodeHeader(p.title),
      'Content-Type': 'text/plain; charset=utf-8',
    };
    if (p.priority === 'high') headers.Priority = 'high';
    headers.Click = p.click ?? this.clickUrl(null);
    try {
      const res = await this.fetch(`${this.baseUrl}/${encodeURIComponent(this.topic)}`, {
        method: 'POST',
        headers,
        body: clip(p.body),
      });
      if (!res.ok) {
        this.log?.warn({ status: res.status }, 'ntfy push rejected');
        return false;
      }
      return true;
    } catch (err) {
      // Never log the URL: it contains the topic, and the topic is the only secret.
      const name = err instanceof Error ? err.name : 'Error';
      this.log?.warn({ error: name }, 'ntfy push failed');
      return false;
    }
  }
}
