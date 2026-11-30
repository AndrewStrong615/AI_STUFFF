import type { ApprovalView, BrowserOut, MessageRow, SessionView, UpdateView, UsageMsg } from '../protocol';

export type ChatItem =
  | { key: string; kind: 'message'; role: 'user' | 'assistant'; text: string; handledBy: string | null; at: number }
  | { key: string; kind: 'update'; update: UpdateView; at: number };

export type ConnStatus = 'connecting' | 'open' | 'reconnecting';

export interface ChatState {
  items: ChatItem[];
  sessions: SessionView[];
  approvals: ApprovalView[];
  usage: UsageMsg | null;
  /** Highest update id seen, for GET /api/updates?since=<id> after a reconnect. */
  lastUpdateId: number | null;
  /** Text of a pending ("one moment") assistant reply, cleared by the next real reply. */
  pending: string | null;
  conn: ConnStatus;
  /** GET /api/state `settings` (voice.*, plan, guard.*), raw. */
  settings: Record<string, unknown> | null;
}

export const initialChatState: ChatState = {
  items: [], sessions: [], approvals: [], usage: null, lastUpdateId: null, pending: null, conn: 'connecting', settings: null,
};

export type ChatAction =
  | { type: 'history'; messages: MessageRow[] }
  | { type: 'server'; msg: BrowserOut; now?: number }
  | { type: 'updates'; updates: UpdateView[] }
  | { type: 'local_user'; text: string; now?: number }
  | { type: 'approval_answered'; request_id: string }
  | { type: 'conn'; status: ConnStatus }
  | { type: 'snapshot'; data: unknown };

/** SQLite datetime('now') is "YYYY-MM-DD HH:MM:SS" in UTC; ISO strings pass through. */
export function toMs(ts: string): number {
  let s = ts.trim();
  if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) s = s.replace(' ', 'T');
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? 0 : ms;
}

const byTime = (a: ChatItem, b: ChatItem) => a.at - b.at;

function rowToItem(r: MessageRow): ChatItem {
  return {
    key: `m${r.id}`, kind: 'message', role: r.role === 'user' ? 'user' : 'assistant',
    text: r.content, handledBy: r.handled_by ?? null, at: toMs(r.created_at),
  };
}

function updateToItem(u: UpdateView): ChatItem {
  return { key: `u${u.id}`, kind: 'update', update: u, at: toMs(u.created_at) };
}

function addUpdates(state: ChatState, updates: UpdateView[]): ChatState {
  const seen = new Set(state.items.map((i) => i.key));
  const fresh = updates.filter((u) => !seen.has(`u${u.id}`));
  let last = state.lastUpdateId;
  for (const u of updates) if (last === null || u.id > last) last = u.id;
  if (!fresh.length) return last === state.lastUpdateId ? state : { ...state, lastUpdateId: last };
  // Live updates arrive in order, so append; catch-up batches are sorted by id.
  const items = [...state.items, ...[...fresh].sort((a, b) => a.id - b.id).map(updateToItem)];
  return { ...state, items, lastUpdateId: last };
}

let localSeq = 0;

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'history': {
      // History replaces all chat messages (including optimistic ones); update lines stay.
      const updates = state.items.filter((i) => i.kind === 'update');
      const msgs = [...action.messages].sort((a, b) => a.id - b.id).map(rowToItem);
      return { ...state, items: [...msgs, ...updates].sort(byTime) };
    }
    case 'local_user': {
      const item: ChatItem = {
        key: `l${++localSeq}`, kind: 'message', role: 'user', text: action.text, handledBy: null,
        at: action.now ?? Date.now(),
      };
      return { ...state, items: [...state.items, item] };
    }
    case 'updates':
      return addUpdates(state, action.updates);
    case 'approval_answered':
      return { ...state, approvals: state.approvals.filter((a) => a.request_id !== action.request_id) };
    case 'conn':
      return state.conn === action.status ? state : { ...state, conn: action.status };
    case 'snapshot':
      return applySnapshot(state, action.data);
    case 'server':
      return applyServer(state, action.msg, action.now ?? Date.now());
  }
}

function applyServer(state: ChatState, msg: BrowserOut, now: number): ChatState {
  switch (msg.type) {
    case 'assistant_text': {
      // The server sends pending replies with empty text; show a placeholder instead.
      if (msg.pending) return { ...state, pending: msg.text || 'Thinking…' };
      const item: ChatItem = {
        key: `l${++localSeq}`, kind: 'message', role: 'assistant', text: msg.text, handledBy: msg.handled_by, at: now,
      };
      return { ...state, items: [...state.items, item], pending: null };
    }
    case 'update': {
      const { type: _type, ...u } = msg;
      return addUpdates(state, [u]);
    }
    case 'usage':
      return { ...state, usage: msg };
    case 'state':
      return { ...state, sessions: msg.sessions ?? [], approvals: msg.approvals ?? [] };
    default:
      return state;
  }
}

/**
 * GET /api/state's exact shape is not fixed by the spec, so read only the fields we
 * recognise: sessions, approvals, and usage (flat or nested).
 */
function applySnapshot(state: ChatState, data: unknown): ChatState {
  if (!data || typeof data !== 'object') return state;
  const d = data as Record<string, unknown>;
  const next = { ...state };
  if (Array.isArray(d.sessions)) next.sessions = d.sessions as SessionView[];
  if (Array.isArray(d.approvals)) next.approvals = d.approvals as ApprovalView[];
  if (d.settings && typeof d.settings === 'object') next.settings = d.settings as Record<string, unknown>;
  const u = (d.usage && typeof d.usage === 'object' ? d.usage : d) as Record<string, unknown>;
  const mode = typeof u.mode === 'string' ? u.mode : typeof d.guard_mode === 'string' ? d.guard_mode : null;
  if (mode !== null && ('five_hour_pct' in u || 'seven_day_pct' in u)) {
    next.usage = {
      type: 'usage', mode,
      five_hour_pct: typeof u.five_hour_pct === 'number' ? u.five_hour_pct : null,
      seven_day_pct: typeof u.seven_day_pct === 'number' ? u.seven_day_pct : null,
    };
  }
  return next;
}

/** Parse one /ws frame; anything that isn't a known BrowserOut is ignored. */
export function parseServerMessage(raw: string): BrowserOut | null {
  try {
    const m = JSON.parse(raw) as { type?: unknown };
    if (m && typeof m === 'object' && ['assistant_text', 'update', 'usage', 'state'].includes(m.type as string)) {
      return m as BrowserOut;
    }
  } catch { /* ignore malformed frames */ }
  return null;
}
