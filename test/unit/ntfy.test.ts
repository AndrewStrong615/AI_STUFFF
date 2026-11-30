import { describe, it, expect } from 'vitest';
import { Ntfy, encodeHeader, type PushableUpdate } from '../../server/src/notify/ntfy.js';

const TOPIC = 'tpc_secret_abcdefghijklmnopqrstuvwx';
const PUBLIC = 'https://jarvis.example.ts.net';

interface Call { url: string; method: string; headers: Record<string, string>; body: string }

/** Never leaves the process. */
function fakeFetch(reply: (c: Call) => Response | Promise<Response> = () => new Response('{}', { status: 200 })) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const c: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string>) },
      body: String(init?.body ?? ''),
    };
    calls.push(c);
    return reply(c);
  }) as typeof fetch;
  return { fn, calls };
}

function logger() {
  const lines: { o: object; m: string }[] = [];
  return { lines, log: { warn: (o: object, m: string) => lines.push({ o, m }) } };
}

const away = () => false;
const here = () => true;

function upd(kind: string, say: string, extra: Partial<PushableUpdate> = {}): PushableUpdate {
  return { kind, priority: 'high', session_id: 's1', project: 'Retina', slug: 'retina', say, ...extra };
}

const TITLE = encodeHeader('JARVIS · Retina');

describe('Ntfy.maybePush', () => {
  it('pushes done when away, with exact url, headers and body', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    expect(await n.maybePush(upd('done', 'Retina finished. Added the login page. PR opened.'), away)).toBe(true);
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0]!;
    expect(c.method).toBe('POST');
    expect(c.url).toBe(`https://ntfy.sh/${TOPIC}`);
    expect(c.body).toBe('Retina finished. Added the login page. PR opened.');
    expect(c.headers.Title).toBe('=?UTF-8?B?SkFSVklTIMK3IFJldGluYQ==?=');
    expect(Buffer.from(c.headers.Title!.slice(10, -2), 'base64').toString('utf8')).toBe('JARVIS · Retina');
    expect(c.headers.Priority).toBeUndefined();
    expect(c.headers.Click).toBe(`${PUBLIC}/?project=retina`);
  });

  it('never pushes progress or started', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    expect(await n.maybePush(upd('progress', 'Reading files', { priority: 'low' }), away)).toBe(false);
    expect(await n.maybePush(upd('started', 'Retina is on it.', { priority: 'normal' }), away)).toBe(false);
    expect(await n.maybePush(upd('nonsense', 'x'), away)).toBe(false);
    expect(f.calls).toHaveLength(0);
  });

  it('pushes nothing while a browser was seen in the last 60 s', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    const asked: number[] = [];
    const seen = (ms: number) => { asked.push(ms); return true; };
    for (const k of ['approval', 'question', 'blocked', 'done', 'failed', 'guard']) {
      expect(await n.maybePush(upd(k, 'x'), seen)).toBe(false);
    }
    expect(f.calls).toHaveLength(0);
    expect(asked.every((ms) => ms === 60_000)).toBe(true);
    expect(await n.maybePush(upd('done', 'x'), here)).toBe(false);
  });

  it('pushes every PUSHED kind when away', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    for (const k of ['approval', 'question', 'blocked', 'done', 'failed', 'guard']) {
      expect(await n.maybePush(upd(k, 'x'), away)).toBe(true);
    }
    expect(f.calls).toHaveLength(6);
  });

  it('urgent kinds get Priority: high; approval body says only to open JARVIS', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    await n.maybePush(upd('approval', 'Retina wants to run rm -rf build. Allow?', { priority: 'urgent' }), away);
    await n.maybePush(upd('question', 'Retina has a question: which DB?', { priority: 'urgent' }), away);
    expect(f.calls[0]!.headers.Priority).toBe('high');
    expect(f.calls[0]!.body).toBe('Retina needs an approval. Open JARVIS.');
    expect(f.calls[0]!.headers.Title).toBe(TITLE);
    expect(f.calls[1]!.headers.Priority).toBe('high');
    expect(f.calls[1]!.body).toBe('Retina has a question: which DB?');
  });

  it('omits ?project= when slug is null (guard alerts)', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: `${PUBLIC}/`, fetch: f.fn });
    await n.maybePush(upd('guard', 'Usage is at 80%. Switching to Saver.', { slug: null, project: 'JARVIS' }), away);
    expect(f.calls[0]!.headers.Click).toBe(`${PUBLIC}/`);
  });

  it('caps the body at 300 chars', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    await n.maybePush(upd('blocked', `Retina is stuck: ${'a'.repeat(500)}`), away);
    await n.push({ title: 'JARVIS', body: 'b'.repeat(400) });
    expect(f.calls[0]!.body.length).toBe(300);
    expect(f.calls[0]!.body.endsWith('...')).toBe(true);
    expect(f.calls[1]!.body.length).toBe(300);
  });

  it('empty topic never sends', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: '  ', publicUrl: PUBLIC, fetch: f.fn });
    expect(await n.maybePush(upd('done', 'x'), away)).toBe(false);
    expect(await n.push({ title: 'JARVIS', body: 'x' })).toBe(false);
    expect(f.calls).toHaveLength(0);
  });

  it('uses a custom baseUrl', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, baseUrl: 'https://ntfy.example.test/', publicUrl: PUBLIC, fetch: f.fn });
    await n.push({ title: 'JARVIS', body: 'x' });
    expect(f.calls[0]!.url).toBe(`https://ntfy.example.test/${TOPIC}`);
  });
});

describe('Ntfy.push', () => {
  it('sends unconditionally with given priority and click', async () => {
    const f = fakeFetch();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn });
    expect(await n.push({ title: 'JARVIS', body: 'Overnight: 2 done.', priority: 'high', click: `${PUBLIC}/?project=sat-dive` })).toBe(true);
    const c = f.calls[0]!;
    expect(c.headers.Title).toBe('JARVIS');
    expect(c.headers.Priority).toBe('high');
    expect(c.headers.Click).toBe(`${PUBLIC}/?project=sat-dive`);
    expect(c.body).toBe('Overnight: 2 done.');
  });

  it('logs network errors without the topic and never throws', async () => {
    const f = fakeFetch(() => { throw new TypeError(`fetch failed: https://ntfy.sh/${TOPIC}`); });
    const { lines, log } = logger();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn, log });
    expect(await n.maybePush(upd('done', 'x'), away)).toBe(false);
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain(TOPIC);
  });

  it('treats a non-2xx reply as not sent and logs without the topic', async () => {
    const f = fakeFetch(() => new Response('too many', { status: 429 }));
    const { lines, log } = logger();
    const n = new Ntfy({ topic: TOPIC, publicUrl: PUBLIC, fetch: f.fn, log });
    expect(await n.push({ title: 'JARVIS', body: 'x' })).toBe(false);
    expect(lines[0]!.o).toEqual({ status: 429 });
    expect(JSON.stringify(lines)).not.toContain(TOPIC);
  });
});

describe('encodeHeader', () => {
  it('leaves ASCII alone and RFC 2047-encodes the rest', () => {
    expect(encodeHeader('JARVIS · SAT Dive')).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    expect(encodeHeader('JARVIS - Retina')).toBe('JARVIS - Retina');
    // The encoded value is a valid fetch header (ByteString).
    expect(() => new Headers({ Title: encodeHeader('JARVIS · 🚀') })).not.toThrow();
  });
});
