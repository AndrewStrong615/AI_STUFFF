import type { DB } from '../db/db.js';
import { getSetting } from '../db/db.js';
import { PLAN_PARALLEL } from '../core.js';

/** Section 10.2. Ordered from least to most strict. */
export const MODES = ['normal', 'saver', 'essentials', 'router_only'] as const;
export type GuardMode = (typeof MODES)[number];

export type Plan = 'pro' | 'max5x' | 'max20x';

export interface Thresholds {
  saver5h: number; saverWeek: number;
  essentials5h: number; essentialsWeek: number;
  routerOnly5h: number;
}

export interface GuardSettings {
  plan: Plan;
  /** The last part of the weekly limit JARVIS never uses. Router-only by week = 100 - this. */
  weeklyReservePct: number;
  thresholds: Thresholds;
  overnightWindow: { start: string; end: string; tz: string };
}

export const DEFAULT_THRESHOLDS: Thresholds = { saver5h: 50, saverWeek: 55, essentials5h: 75, essentialsWeek: 70, routerOnly5h: 90 };

export const DEFAULT_SETTINGS: GuardSettings = {
  plan: 'pro',
  weeklyReservePct: 25,
  thresholds: DEFAULT_THRESHOLDS,
  overnightWindow: { start: '00:30', end: '06:30', tz: 'America/Chicago' },
};

/** Points below a threshold usage must fall before the Guard relaxes (no flip-flopping). */
export const HYSTERESIS = 5;

export const MODE_LABEL: Record<GuardMode, string> = {
  normal: 'Normal', saver: 'Saver', essentials: 'Essentials', router_only: 'Router-only',
};

export function rank(m: GuardMode): number {
  return MODES.indexOf(m);
}

export function isMode(v: unknown): v is GuardMode {
  return typeof v === 'string' && (MODES as readonly string[]).includes(v);
}

/** Entry thresholds per mode. Normal has none. */
export function entryThresholds(mode: GuardMode, s: Pick<GuardSettings, 'thresholds' | 'weeklyReservePct'>): { fiveHour: number; week: number } | null {
  const t = s.thresholds;
  switch (mode) {
    case 'saver': return { fiveHour: t.saver5h, week: t.saverWeek };
    case 'essentials': return { fiveHour: t.essentials5h, week: t.essentialsWeek };
    case 'router_only': return { fiveHour: t.routerOnly5h, week: 100 - s.weeklyReservePct };
    default: return null;
  }
}

function crosses(mode: GuardMode, five: number | null, week: number | null, s: GuardSettings, slack: number): boolean {
  const th = entryThresholds(mode, s);
  if (!th) return true;
  return (five !== null && five >= th.fiveHour - slack) || (week !== null && week >= th.week - slack);
}

/** The strictest mode whose entry rule matches, ignoring history. Unknown usage (both null) is Saver. */
export function targetMode(five: number | null, week: number | null, s: GuardSettings): GuardMode {
  if (five === null && week === null) return 'saver';
  for (let i = MODES.length - 1; i > 0; i--) {
    const m = MODES[i] as GuardMode;
    if (crosses(m, five, week, s, 0)) return m;
  }
  return 'normal';
}

/**
 * The next mode given the current one. Stricter moves happen at once; a move back to a less
 * strict mode only once usage is HYSTERESIS points below the threshold of the mode being left.
 * Unknown usage always means Saver.
 */
export function nextMode(current: GuardMode, five: number | null, week: number | null, s: GuardSettings): GuardMode {
  if (five === null && week === null) return 'saver';
  const target = targetMode(five, week, s);
  if (rank(target) >= rank(current)) return target;
  let m = current;
  while (rank(m) > rank(target) && !crosses(m, five, week, s, HYSTERESIS)) m = MODES[rank(m) - 1] as GuardMode;
  return m;
}

export interface ModeRules {
  /** Project sessions that may work at once. */
  parallel: number;
  /** Opus allowed when asked. */
  opus: boolean;
  /** on | short (1-sentence replies) | questions (questions only) | paused. */
  brain: 'on' | 'short' | 'questions' | 'paused';
  /** allowed | override (needs "override") | refused (offer overnight). */
  newTasks: 'allowed' | 'override' | 'refused';
}

export function rulesFor(mode: GuardMode, plan: Plan): ModeRules {
  switch (mode) {
    case 'normal': return { parallel: PLAN_PARALLEL[plan] ?? 1, opus: true, brain: 'on', newTasks: 'allowed' };
    case 'saver': return { parallel: 1, opus: false, brain: 'short', newTasks: 'allowed' };
    // No new sessions without "override"; 1 slot so an overridden task can still run. Running tasks finish.
    case 'essentials': return { parallel: 1, opus: false, brain: 'questions', newTasks: 'override' };
    case 'router_only': return { parallel: 0, opus: false, brain: 'paused', newTasks: 'refused' };
  }
}

function parse(v: string | undefined): unknown {
  if (v === undefined) return undefined;
  try { return JSON.parse(v); } catch { return v; }
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' && v ? v : d);

/** Reads the guard.* settings (as stored by PUT /api/settings) with defaults. */
export function loadGuardSettings(db: DB, defaultPlan: Plan = 'pro'): GuardSettings {
  const planRaw = parse(getSetting(db, 'plan'));
  const plan: Plan = planRaw === 'pro' || planRaw === 'max5x' || planRaw === 'max20x' ? planRaw : defaultPlan;
  const t = (parse(getSetting(db, 'guard.thresholds')) ?? {}) as Partial<Record<keyof Thresholds, unknown>>;
  const w = (parse(getSetting(db, 'guard.overnightWindow')) ?? {}) as Partial<Record<'start' | 'end' | 'tz', unknown>>;
  const d = DEFAULT_SETTINGS;
  return {
    plan,
    weeklyReservePct: num(parse(getSetting(db, 'guard.weeklyReservePct')), d.weeklyReservePct),
    thresholds: {
      saver5h: num(t.saver5h, d.thresholds.saver5h), saverWeek: num(t.saverWeek, d.thresholds.saverWeek),
      essentials5h: num(t.essentials5h, d.thresholds.essentials5h), essentialsWeek: num(t.essentialsWeek, d.thresholds.essentialsWeek),
      routerOnly5h: num(t.routerOnly5h, d.thresholds.routerOnly5h),
    },
    overnightWindow: {
      start: str(w.start, d.overnightWindow.start), end: str(w.end, d.overnightWindow.end), tz: str(w.tz, d.overnightWindow.tz),
    },
  };
}

/** Local wall-clock parts of `ms` in `tz`. */
export function zoned(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute) };
}

/** Is `ms` inside the HH:MM–HH:MM window in its time zone? Handles windows that cross midnight. */
export function inWindow(ms: number, w: { start: string; end: string; tz: string }): boolean {
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const z = zoned(ms, w.tz);
  const now = z.h * 60 + z.mi;
  const a = toMin(w.start);
  const b = toMin(w.end);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}
