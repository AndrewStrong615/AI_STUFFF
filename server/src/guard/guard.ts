import type { DB } from '../db/db.js';
import { getSetting, setSetting } from '../db/db.js';
import type { GuardPort, TaskCheck } from '../core.js';
import type { UsageStatus } from '../router/router.js';
import {
  DEFAULT_SETTINGS, MODE_LABEL, entryThresholds, inWindow, isMode, nextMode, rank, rulesFor,
  type GuardMode, type GuardSettings, type ModeRules,
} from './modes.js';

export interface UsageSample {
  session_id: string | null;
  five_hour_pct: number | null; five_hour_resets_at: number | null;
  seven_day_pct: number | null; seven_day_resets_at: number | null;
  context_pct: number | null;
}

export interface Why { five_hour_pct: number | null; seven_day_pct: number | null }

/** No sample with rate limits for this long → usage "unknown" (Section 10.1). */
export const STALE_MS = 30 * 60 * 1000;

const PRUNE_MS = 8 * 24 * 3_600_000;
const MODE_KEY = 'guard.mode';

const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const pct = (n: number) => `${Math.round(n)}%`;

export interface Reading {
  known: boolean;
  five_hour_pct: number | null; five_hour_resets_at: number | null;
  seven_day_pct: number | null; seven_day_resets_at: number | null;
}

/**
 * Current usage from usage_samples. Unknown when no sample with a rate limit arrived in the last
 * 30 minutes. Each window takes its latest non-null value that is still before its resets_at.
 */
export function readUsage(db: DB, now: number): Reading {
  const none: Reading = { known: false, five_hour_pct: null, five_hour_resets_at: null, seven_day_pct: null, seven_day_resets_at: null };
  const fresh = db.prepare(
    `SELECT 1 FROM usage_samples WHERE created_at >= ? AND (five_hour_pct IS NOT NULL OR seven_day_pct IS NOT NULL) LIMIT 1`,
  ).get(sqlTime(now - STALE_MS));
  if (!fresh) return none;
  const nowSec = Math.floor(now / 1000);
  const latest = (col: 'five_hour' | 'seven_day') => db.prepare(
    `SELECT ${col}_pct AS p, ${col}_resets_at AS r FROM usage_samples
      WHERE ${col}_pct IS NOT NULL AND (${col}_resets_at IS NULL OR ${col}_resets_at > ?) AND created_at <= ?
      ORDER BY created_at DESC, id DESC LIMIT 1`,
  ).get(nowSec, sqlTime(now)) as { p: number; r: number | null } | undefined;
  const f = latest('five_hour');
  const w = latest('seven_day');
  if (!f && !w) return none;
  return {
    known: true,
    five_hour_pct: f?.p ?? null, five_hour_resets_at: f?.r ?? null,
    seven_day_pct: w?.p ?? null, seven_day_resets_at: w?.r ?? null,
  };
}

/** The window that is closest to (or furthest past) its threshold for `mode`. */
function driver(mode: GuardMode, why: Why, s: Pick<GuardSettings, 'thresholds' | 'weeklyReservePct'>): { window: '5h' | 'week'; pct: number } | null {
  const th = entryThresholds(mode === 'normal' ? 'saver' : mode, s)!;
  const f = why.five_hour_pct;
  const w = why.seven_day_pct;
  if (f === null && w === null) return null;
  if (f === null) return { window: 'week', pct: w! };
  if (w === null) return { window: '5h', pct: f };
  return f / th.fiveHour >= w / th.week ? { window: '5h', pct: f } : { window: 'week', pct: w };
}

function usagePhrase(d: { window: '5h' | 'week'; pct: number }): string {
  return d.window === 'week' ? `Usage is at ${pct(d.pct)} for the week` : `Usage is at ${pct(d.pct)} of the 5-hour limit`;
}

/** Section 10.2 Usage Guard. Implements GuardPort; the extra methods are for the server and supervisor. */
export class Guard implements GuardPort {
  onModeChange?: (from: string, to: string, why: Why) => void;
  private readonly db: DB;
  private readonly settings: () => GuardSettings;
  private readonly now: () => number;
  private current: GuardMode;
  private reading: Reading;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(o: { db: DB; settings: () => GuardSettings; now?: () => number }) {
    this.db = o.db;
    this.settings = o.settings;
    this.now = o.now ?? Date.now;
    const saved = getSetting(this.db, MODE_KEY);
    let parsed: unknown = saved;
    try { parsed = saved === undefined ? undefined : JSON.parse(saved); } catch { /* plain string */ }
    // Start from the saved mode so hysteresis survives restarts; recompute silently.
    this.current = isMode(parsed) ? parsed : 'saver';
    this.reading = readUsage(this.db, this.now());
    this.current = this.computeNext();
    this.persist();
  }

  /** Writes a statusline sample to usage_samples and recomputes the mode. */
  ingest(s: UsageSample): void {
    this.db.prepare(
      `INSERT INTO usage_samples (session_id, five_hour_pct, five_hour_resets_at, seven_day_pct, seven_day_resets_at, context_pct, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(s.session_id, s.five_hour_pct, s.five_hour_resets_at, s.seven_day_pct, s.seven_day_resets_at, s.context_pct, sqlTime(this.now()));
    this.prune();
    this.recompute();
  }

  /** Re-reads usage and moves the mode (with hysteresis). Also called on a timer to catch stale usage. */
  recompute(): void {
    this.reading = readUsage(this.db, this.now());
    const to = this.computeNext();
    const from = this.current;
    if (to === from) return;
    this.current = to;
    this.persist();
    this.onModeChange?.(from, to, this.why());
  }

  /** Runs recompute() every `ms` (default 1 minute). */
  start(ms = 60_000): void {
    this.stop();
    this.timer = setInterval(() => this.recompute(), ms);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---------- GuardPort ----------

  mode(): GuardMode { return this.current; }

  rules(): ModeRules { return rulesFor(this.current, this.settings().plan); }

  maxParallel(): number { return this.rules().parallel; }

  checkNewTask(o: { override?: boolean }): TaskCheck {
    this.recompute();
    const r = this.rules();
    if (r.newTasks === 'allowed') return { allow: true };
    const s = this.settings();
    const d = driver(this.current, this.why(), s);
    const phrase = d ? usagePhrase(d) : 'Usage is high';
    if (r.newTasks === 'override') {
      if (o.override) return { allow: true };
      return { allow: false, status: 'guard_blocked', reason: `${phrase}, so I'm only starting new tasks if you add "override".` };
    }
    const reserve = this.atReserve() ? ', your reserve line,' : ',';
    const p = this.atReserve() && this.reading.seven_day_pct !== null
      ? `Usage is at ${pct(this.reading.seven_day_pct)} for the week` : phrase;
    return {
      allow: false, status: 'guard_blocked', offerOvernight: true,
      reason: `${p}${reserve} so I'm not starting new tasks now. Want me to add it to the overnight queue instead?`,
    };
  }

  workerModel(useOpus?: boolean): string {
    return useOpus && this.rules().opus ? 'opus' : 'sonnet';
  }

  usage(): UsageStatus {
    this.recompute();
    const r = this.reading;
    if (!r.known) return { five_hour_pct: null, seven_day_pct: null, resets: { five_hour: null, seven_day: null }, mode: this.current };
    return {
      five_hour_pct: r.five_hour_pct, seven_day_pct: r.seven_day_pct,
      resets: { five_hour: r.five_hour_resets_at, seven_day: r.seven_day_resets_at }, mode: this.current,
    };
  }

  brainRefusal(): string | null {
    if (this.current !== 'router_only') return null;
    const d = driver('router_only', this.why(), this.settings());
    const phrase = d ? usagePhrase(d) : 'Usage is very high';
    return `${phrase}, so my brain is paused and only simple commands work until it drops.`;
  }

  // ---------- extras ----------

  /** Weekly usage is at or past the reserve line (100 - guard.weeklyReservePct). */
  atReserve(): boolean {
    const w = this.reading.known ? this.reading.seven_day_pct : null;
    return w !== null && w >= 100 - this.settings().weeklyReservePct;
  }

  /** Now is inside guard.overnightWindow, in its time zone. */
  inOvernightWindow(): boolean {
    return inWindow(this.now(), this.settings().overnightWindow);
  }

  /** True when usage is "unknown" (no rate limits in the last 30 minutes). */
  unknown(): boolean { return !this.reading.known; }

  /** Text for the mode-change 'guard' update. */
  static announce(to: string, why: Why, from?: string, s: Pick<GuardSettings, 'thresholds' | 'weeklyReservePct'> = DEFAULT_SETTINGS): string {
    const mode: GuardMode = isMode(to) ? to : 'saver';
    const label = MODE_LABEL[mode];
    const back = from !== undefined && isMode(from) && rank(mode) < rank(from) ? 'back ' : '';
    if (why.five_hour_pct === null && why.seven_day_pct === null) {
      return `I can't read usage right now, so I'm switching ${back}to ${label}.`;
    }
    if (mode === 'normal') {
      const parts = [
        why.five_hour_pct !== null ? `${pct(why.five_hour_pct)} of the 5-hour limit` : null,
        why.seven_day_pct !== null ? `${pct(why.seven_day_pct)} for the week` : null,
      ].filter(Boolean).join(' and ');
      return `Usage is down to ${parts}. I'm switching ${back}to Normal.`;
    }
    const d = driver(mode, why, s)!;
    return `${usagePhrase(d)}. I'm switching ${back}to ${label}.`;
  }

  private why(): Why {
    return this.reading.known
      ? { five_hour_pct: this.reading.five_hour_pct, seven_day_pct: this.reading.seven_day_pct }
      : { five_hour_pct: null, seven_day_pct: null };
  }

  private computeNext(): GuardMode {
    const w = this.why();
    return nextMode(this.current, w.five_hour_pct, w.seven_day_pct, this.settings());
  }

  private lastPrune = 0;

  /** Keeps usage_samples small: samples older than 8 days can't matter to a 7-day window. Hourly at most. */
  private prune(): void {
    const now = this.now();
    if (now - this.lastPrune < 3_600_000) return;
    this.lastPrune = now;
    this.db.prepare('DELETE FROM usage_samples WHERE created_at < ?').run(sqlTime(now - PRUNE_MS));
  }

  private persist(): void {
    setSetting(this.db, MODE_KEY, JSON.stringify(this.current));
  }
}
