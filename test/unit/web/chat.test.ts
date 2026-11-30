import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApi, HttpError, loginErrorMessage, UnauthorizedError } from '../../../web/src/api';
import { chatReducer, initialChatState, parseServerMessage, toMs, type ChatState } from '../../../web/src/chat/store';
import { backoffMs, JarvisSocket, wsUrl } from '../../../web/src/chat/socket';
import { formatUsage } from '../../../web/src/usage/format';
import { UsageChip } from '../../../web/src/usage/UsageChip';
import { ProjectsDrawer } from '../../../web/src/projects/ProjectsDrawer';
import type { ApprovalView, SessionView, UpdateView } from '../../../web/src/protocol';

const upd = (id: number, extra: Partial<UpdateView> = {}): UpdateView => ({
  id, session_id: 'jw-retina', task_id: null, kind: 'progress', priority: 'low', text: `u${id}`,
  created_at: `2026-11-30 02:00:${String(id).padStart(2, '0')}`, speak: false, ...extra,
});
const approval: ApprovalView = {
  request_id: 'r1', session_id: 'jw-retina', project: 'Retina.ai', tool_name: 'Bash',
  description: 'run the test suite', input_preview: 'npm test', created_at: '2026-11-30 02:00:00',
};
const session: SessionView = {
  id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai', url: null,
  status: 'waiting_approval', context_pct: 18, last_seen_at: null, last_report: 'Tests are running',
};

function res(status: number, body?: unknown): Response {
  return new Response(body === undefined ? '' : JSON.stringify(body), { status });
}

describe('login + api', () => {
  it('maps login failures to the spec text', () => {
    expect(loginErrorMessage(401)).toBe('Wrong passphrase');
    expect(loginErrorMessage(429)).toBe('Too many tries, wait 15 minutes');
  });

  it('posts the passphrase and surfaces 401/429 as HttpError, not UnauthorizedError', async () => {
    const f = vi.fn(async () => res(401));
    const api = createApi(f);
    const err = await api.login('nope').catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).not.toBeInstanceOf(UnauthorizedError);
    expect(err.status).toBe(401);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/login');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ passphrase: 'nope' });
    f.mockResolvedValueOnce(res(429));
    expect((await api.login('x').catch((e) => e)).status).toBe(429);
  });

  it('any other 401 throws UnauthorizedError (back to login)', async () => {
    const api = createApi(async () => res(401));
    await expect(api.messages()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(api.updates(3)).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(api.state()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('reads messages and updates with the spec query strings', async () => {
    const f = vi.fn(async (url: string) =>
      url.startsWith('/api/messages') ? res(200, { messages: [{ id: 1 }] }) : res(200, { updates: [upd(4)] }));
    const api = createApi(f);
    expect(await api.messages()).toEqual([{ id: 1 }]);
    expect(await api.updates(7)).toEqual([upd(4)]);
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/messages?limit=50', '/api/updates?since=7']);
  });
});

describe('usage chip', () => {
  it('formats like the spec, with unknown for nulls', () => {
    expect(formatUsage({ five_hour_pct: 34, seven_day_pct: 52.4, mode: 'Normal' })).toBe('5h 34% · week 52% · Normal');
    expect(formatUsage({ five_hour_pct: null, seven_day_pct: 52, mode: 'saver' })).toBe('5h unknown · week 52% · Saver');
    expect(formatUsage(null)).toBe('5h unknown · week unknown · unknown');
  });
  it('renders', () => {
    const html = renderToStaticMarkup(createElement(UsageChip, { usage: { type: 'usage', five_hour_pct: 34, seven_day_pct: 52, mode: 'Normal' } }));
    expect(html).toContain('5h 34% · week 52% · Normal');
  });
});

describe('projects drawer', () => {
  it('lists sessions and approvals with Allow/Deny', () => {
    const html = renderToStaticMarkup(createElement(ProjectsDrawer, {
      open: true, onClose: () => {}, sessions: [session], approvals: [approval], onAnswer: () => {},
    }));
    for (const s of ['Retina.ai', 'worker', 'waiting approval', 'Tests are running', 'run the test suite', 'npm test', 'Allow', 'Deny']) {
      expect(html).toContain(s);
    }
  });
});

describe('chat store', () => {
  const s0: ChatState = initialChatState;

  it('parses SQLite timestamps as UTC', () => {
    expect(toMs('2026-11-30 02:00:00')).toBe(Date.UTC(2026, 10, 30, 2, 0, 0));
    expect(toMs('2026-11-30T02:00:00.000Z')).toBe(Date.UTC(2026, 10, 30, 2, 0, 0));
  });

  it('loads history in id order', () => {
    const s = chatReducer(s0, { type: 'history', messages: [
      { id: 2, role: 'assistant', channel: 'text', handled_by: 'router', content: 'Sent to Retina', created_at: '2026-11-30 02:00:01' },
      { id: 1, role: 'user', channel: 'text', handled_by: 'router', content: 'tell retina to run tests', created_at: '2026-11-30 02:00:00' },
    ] });
    expect(s.items.map((i) => (i.kind === 'message' ? `${i.role}:${i.text}` : ''))).toEqual([
      'user:tell retina to run tests', 'assistant:Sent to Retina',
    ]);
  });

  it('renders assistant_text, clears a pending reply, keeps usage and state', () => {
    let s = chatReducer(s0, { type: 'local_user', text: 'hi' });
    s = chatReducer(s, { type: 'server', msg: { type: 'assistant_text', text: 'One moment', speak: true, handled_by: 'brain', pending: true } });
    expect(s.pending).toBe('One moment');
    s = chatReducer(s, { type: 'server', msg: { type: 'assistant_text', text: 'Hello', speak: true, handled_by: 'brain' } });
    expect(s.pending).toBeNull();
    expect(s.items.at(-1)).toMatchObject({ role: 'assistant', text: 'Hello', handledBy: 'brain' });
    s = chatReducer(s, { type: 'server', msg: { type: 'usage', five_hour_pct: 1, seven_day_pct: 2, mode: 'Normal' } });
    expect(s.usage?.mode).toBe('Normal');
    s = chatReducer(s, { type: 'server', msg: { type: 'state', sessions: [session], approvals: [approval] } });
    expect(s.approvals).toHaveLength(1);
    s = chatReducer(s, { type: 'approval_answered', request_id: 'r1' });
    expect(s.approvals).toHaveLength(0);
  });

  it('dedupes updates and tracks the last id for catch-up', () => {
    let s = chatReducer(s0, { type: 'server', msg: { type: 'update', ...upd(5) } });
    s = chatReducer(s, { type: 'updates', updates: [upd(7), upd(5), upd(6)] });
    expect(s.lastUpdateId).toBe(7);
    expect(s.items.map((i) => i.key)).toEqual(['u5', 'u6', 'u7']);
    expect(s.items[0]).not.toHaveProperty('update.type');
  });

  it('keeps update lines when history reloads', () => {
    let s = chatReducer(s0, { type: 'updates', updates: [upd(3, { kind: 'done', priority: 'high' })] });
    s = chatReducer(s, { type: 'local_user', text: 'optimistic' });
    s = chatReducer(s, { type: 'history', messages: [
      { id: 1, role: 'user', channel: 'text', handled_by: 'router', content: 'hi', created_at: '2026-11-30 02:00:00' },
    ] });
    expect(s.items.map((i) => i.key)).toEqual(['m1', 'u3']);
  });

  it('reads what it recognises from /api/state', () => {
    const s = chatReducer(s0, { type: 'snapshot', data: {
      sessions: [session], approvals: [approval], usage: { five_hour_pct: 34, seven_day_pct: null }, guard_mode: 'Normal',
    } });
    expect(s.sessions).toHaveLength(1);
    expect(s.usage).toEqual({ type: 'usage', five_hour_pct: 34, seven_day_pct: null, mode: 'Normal' });
    expect(chatReducer(s0, { type: 'snapshot', data: null })).toBe(s0);
  });

  it('ignores unknown or malformed frames', () => {
    expect(parseServerMessage('not json')).toBeNull();
    expect(parseServerMessage('{"type":"nope"}')).toBeNull();
    expect(parseServerMessage('{"type":"usage","five_hour_pct":null,"seven_day_pct":null,"mode":"Normal"}')?.type).toBe('usage');
  });
});

describe('socket', () => {
  it('builds a same-origin ws/wss url', () => {
    expect(wsUrl({ protocol: 'https:', host: 'jarvis.tail.ts.net' })).toBe('wss://jarvis.tail.ts.net/ws');
    expect(wsUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/ws');
  });

  it('backs off exponentially to a cap', () => {
    const r = () => 1;
    expect([0, 1, 2, 3, 10].map((a) => backoffMs(a, r))).toEqual([500, 1000, 2000, 4000, 15000]);
    expect(backoffMs(0, () => 0)).toBe(400);
  });

  it('sends user_text, reconnects after a drop and flags the reconnect', () => {
    class FakeWs {
      static all: FakeWs[] = [];
      readyState = 0; sent: string[] = [];
      onopen: ((e: unknown) => void) | null = null;
      onclose: ((e: { code: number }) => void) | null = null;
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor(public url: string) { FakeWs.all.push(this); }
      send(d: string) { this.sent.push(d); }
      close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
      open() { this.readyState = 1; this.onopen?.({}); }
      drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
    }
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const opens: boolean[] = [];
    const got: string[] = [];
    let downs = 0;
    const sock = new JarvisSocket(
      { url: 'ws://x/ws', create: (u) => new FakeWs(u), setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} },
      { onOpen: (re) => opens.push(re), onDown: () => downs++, onMessage: (m) => got.push(m.type) },
    );
    expect(sock.send({ type: 'user_text', text: 'hi', channel: 'text' })).toBe(false);
    FakeWs.all[0]!.open();
    expect(sock.send({ type: 'user_text', text: 'hi', channel: 'text' })).toBe(true);
    expect(JSON.parse(FakeWs.all[0]!.sent[0]!)).toEqual({ type: 'user_text', text: 'hi', channel: 'text' });
    FakeWs.all[0]!.onmessage?.({ data: '{"type":"assistant_text","text":"Hello","speak":true,"handled_by":"router"}' });
    expect(got).toEqual(['assistant_text']);

    FakeWs.all[0]!.drop();
    expect(downs).toBe(1);
    expect(timers).toHaveLength(1);
    timers[0]!.fn();
    expect(FakeWs.all).toHaveLength(2);
    FakeWs.all[1]!.open();
    expect(opens).toEqual([false, true]);

    sock.close();
    expect(timers).toHaveLength(1); // no reconnect after an explicit close
  });
});
