import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, setSetting, type DB } from '../../server/src/db/db.js';
import { Guard, type UsageSample } from '../../server/src/guard/guard.js';
import { DEFAULT_SETTINGS, loadGuardSettings, nextMode, targetMode, type GuardSettings, type Plan } from '../../server/src/guard/modes.js';

// Mon 2026-11-30 18:00 UTC = 12:00 Central.
const T0 = Date.UTC(2026, 10, 30, 18, 0, 0);
const MIN = 60_000;

function sample(five: number | null, week: number | null, now: number): UsageSample {
  const sec = Math.floor(now / 1000);
  return {
    session_id: 'brain',
    five_hour_pct: five, five_hour_resets_at: five === null ? null : sec + 3 * 3600,
    seven_day_pct: week, seven_day_resets_at: week === null ? null : sec + 3 * 86400,
    context_pct: 10,
  };
}

function setup(plan: Plan = 'max5x', over: Partial<GuardSettings> = {}) {
  const db = openDb(':memory:');
  let now = T0;
  const settings = { ...DEFAULT_SETTINGS, plan, ...over };
  const guard = new Guard({ db, settings: () => settings, now: () => now });
  const changes: { from: string; to: string; text: string }[] = [];
  guard.onModeChange = (from, to, why) => changes.push({ from, to, text: Guard.announce(to, why, from) });
  return {
    db, guard, changes,
    feed: (five: number | null, week: number | null) => guard.ingest(sample(five, week, now)),
    advance: (ms: number) => { now += ms; },
  };
}

describe('Guard modes (Section 10.2)', () => {
  it('moves Normal → Saver → Essentials → Router-only and back with 5-point hysteresis', () => {
    const { guard, feed, changes } = setup();
    feed(10, 20);
    expect(guard.mode()).toBe('normal');
    feed(50, 20);
    expect(guard.mode()).toBe('saver');
    feed(74, 20);
    expect(guard.mode()).toBe('saver');
    feed(75, 20);
    expect(guard.mode()).toBe('essentials');
    feed(90, 20);
    expect(guard.mode()).toBe('router_only');

    // Back down: must be 5 points below the threshold of the mode being left.
    feed(86, 20);
    expect(guard.mode()).toBe('router_only');
    feed(85, 20);
    expect(guard.mode()).toBe('router_only');
    feed(84.9, 20);
    expect(guard.mode()).toBe('essentials');
    feed(71, 20);
    expect(guard.mode()).toBe('essentials');
    feed(69, 20);
    expect(guard.mode()).toBe('saver');
    feed(46, 20);
    expect(guard.mode()).toBe('saver');
    feed(44, 20);
    expect(guard.mode()).toBe('normal');

    // The Guard starts in Saver (usage unknown) until the first reading arrives.
    expect(changes.map((c) => `${c.from}>${c.to}`)).toEqual([
      'saver>normal', 'normal>saver', 'saver>essentials', 'essentials>router_only',
      'router_only>essentials', 'essentials>saver', 'saver>normal',
    ]);
  });

  it('a big drop jumps several modes at once', () => {
    const { guard, feed } = setup();
    feed(95, 10);
    expect(guard.mode()).toBe('router_only');
    feed(10, 10);
    expect(guard.mode()).toBe('normal');
  });

  it('weekly thresholds work the same way, and the strictest match wins', () => {
    const { guard, feed } = setup();
    feed(10, 55);
    expect(guard.mode()).toBe('saver');
    feed(10, 70);
    expect(guard.mode()).toBe('essentials');
    feed(80, 60);
    expect(guard.mode()).toBe('essentials');
    feed(91, 60);
    expect(guard.mode()).toBe('router_only');
  });

  // With the default 25% reserve, 80% weekly is past the reserve line (router-only), so R20 is
  // checked with the reserve lowered to 15% (line at 85%).
  it('R20: 80% weekly → Essentials, new tasks need "override" and the reason says why', () => {
    const { guard, feed, changes } = setup('max5x', { weeklyReservePct: 15 });
    feed(10, 80);
    expect(guard.mode()).toBe('essentials');
    expect(changes.at(-1)?.text).toBe("Usage is at 80% for the week. I'm switching to Essentials.");
    const c = guard.checkNewTask({});
    expect(c.allow).toBe(false);
    if (c.allow) return;
    expect(c.status).toBe('guard_blocked');
    expect(c.reason).toBe('Usage is at 80% for the week, so I\'m only starting new tasks if you add "override".');
    expect(c.reason.split(/[.!?](\s|$)/).filter((x) => x.trim()).length).toBe(1);
    expect(c.offerOvernight).toBeFalsy();
    expect(guard.checkNewTask({ override: true })).toEqual({ allow: true });
    expect(guard.brainRefusal()).toBeNull();
  });

  it('missing rate limits for 30 minutes → Saver and usage "unknown"', () => {
    const { guard, feed, advance } = setup();
    feed(10, 10);
    expect(guard.mode()).toBe('normal');
    // Samples keep coming but rate_limits vanished from the JSON.
    advance(20 * MIN);
    feed(null, null);
    guard.recompute();
    expect(guard.mode()).toBe('normal');
    advance(11 * MIN);
    feed(null, null);
    expect(guard.mode()).toBe('saver');
    expect(guard.unknown()).toBe(true);
    expect(guard.usage()).toEqual({ five_hour_pct: null, seven_day_pct: null, resets: { five_hour: null, seven_day: null }, mode: 'saver' });
  });

  it('no samples at all for 30 minutes (timer recompute) → Saver', () => {
    const { guard, feed, advance, changes } = setup();
    feed(10, 10);
    advance(31 * MIN);
    guard.recompute();
    expect(guard.mode()).toBe('saver');
    expect(changes.at(-1)?.text).toBe("I can't read usage right now, so I'm switching to Saver.");
  });

  it('never had a sample → Saver', () => {
    const { guard } = setup();
    expect(guard.mode()).toBe('saver');
    expect(guard.usage().five_hour_pct).toBeNull();
  });

  it('each window may be missing: uses the latest non-null value still before its resets_at', () => {
    const { guard, feed, db, advance } = setup();
    const now = T0;
    feed(30, 60);
    // Week only, 5h missing: keeps last 5h value.
    advance(MIN);
    guard.ingest({ ...sample(null, 62, now + MIN) });
    expect(guard.usage()).toMatchObject({ five_hour_pct: 30, seven_day_pct: 62, mode: 'saver' });
    // A 5h value whose reset has passed is ignored.
    db.prepare('UPDATE usage_samples SET five_hour_resets_at = ? WHERE five_hour_pct IS NOT NULL').run(Math.floor(now / 1000) - 1);
    expect(guard.usage().five_hour_pct).toBeNull();
    expect(guard.usage().seven_day_pct).toBe(62);
    expect(guard.usage().resets.seven_day).toBe(Math.floor((now + MIN) / 1000) + 3 * 86400);
  });

  it('remembers the mode across restarts so hysteresis holds', () => {
    const db = openDb(':memory:');
    const now = T0;
    const s = () => ({ ...DEFAULT_SETTINGS, plan: 'max5x' as Plan });
    const g1 = new Guard({ db, settings: s, now: () => now });
    g1.ingest(sample(80, 10, now));
    expect(g1.mode()).toBe('essentials');
    g1.ingest(sample(72, 10, now));
    const g2 = new Guard({ db, settings: s, now: () => now });
    expect(g2.mode()).toBe('essentials');
  });
});

describe('reserve line and router-only', () => {
  it('at the reserve line atReserve() is true and new tasks are refused with the overnight offer', () => {
    const { guard, feed, changes } = setup();
    feed(20, 74);
    expect(guard.atReserve()).toBe(false);
    feed(20, 75);
    expect(guard.atReserve()).toBe(true);
    expect(guard.mode()).toBe('router_only');
    expect(changes.at(-1)?.text).toBe("Usage is at 75% for the week. I'm switching to Router-only.");
    const c = guard.checkNewTask({ override: true });
    expect(c).toMatchObject({ allow: false, status: 'guard_blocked', offerOvernight: true });
    if (c.allow) return;
    expect(c.reason).toContain('75% for the week');
    expect(c.reason).toContain('reserve line');
    expect(c.reason).toContain('overnight queue');
    expect(guard.maxParallel()).toBe(0);
    expect(guard.brainRefusal()).toBe('Usage is at 75% for the week, so my brain is paused and only simple commands work until it drops.');
  });

  it('the reserve line follows guard.weeklyReservePct', () => {
    const { guard, feed } = setup('max5x', { weeklyReservePct: 40 });
    feed(10, 60);
    expect(guard.atReserve()).toBe(true);
    expect(guard.mode()).toBe('router_only');
  });

  it('router-only by 5h names the 5-hour limit', () => {
    const { guard, feed } = setup();
    feed(92, 10);
    const c = guard.checkNewTask({});
    expect(c.allow).toBe(false);
    if (c.allow) return;
    expect(c.reason).toBe("Usage is at 92% of the 5-hour limit, so I'm not starting new tasks now. Want me to add it to the overnight queue instead?");
    expect(guard.atReserve()).toBe(false);
  });
});

describe('parallel and models', () => {
  it.each([['pro', 1], ['max5x', 2], ['max20x', 3]] as const)('Normal on %s allows %i sessions', (plan, n) => {
    const { guard, feed } = setup(plan);
    feed(10, 10);
    expect(guard.maxParallel()).toBe(n);
  });

  it('Saver 1, Essentials 1 (override only), Router-only 0 on every plan', () => {
    for (const plan of ['pro', 'max5x', 'max20x'] as const) {
      const { guard, feed } = setup(plan);
      feed(60, 10);
      expect(guard.maxParallel()).toBe(1);
      expect(guard.checkNewTask({})).toEqual({ allow: true });
      feed(80, 10);
      expect(guard.maxParallel()).toBe(1);
      feed(95, 10);
      expect(guard.maxParallel()).toBe(0);
    }
  });

  it('Opus only when asked and only in Normal', () => {
    const { guard, feed } = setup();
    feed(10, 10);
    expect(guard.workerModel(true)).toBe('opus');
    expect(guard.workerModel(false)).toBe('sonnet');
    expect(guard.workerModel()).toBe('sonnet');
    for (const [f, mode] of [[60, 'saver'], [80, 'essentials'], [95, 'router_only']] as const) {
      feed(f, 10);
      expect(guard.mode()).toBe(mode);
      expect(guard.workerModel(true)).toBe('sonnet');
    }
  });
});

describe('overnight window', () => {
  it('is 00:30–06:30 Central by default', () => {
    const db = openDb(':memory:');
    let now = 0;
    const g = new Guard({ db, settings: () => DEFAULT_SETTINGS, now: () => now });
    const central = (h: number, m: number) => Date.UTC(2026, 11, 1, h + 6, m); // CST = UTC-6
    now = central(0, 29); expect(g.inOvernightWindow()).toBe(false);
    now = central(0, 30); expect(g.inOvernightWindow()).toBe(true);
    now = central(3, 0); expect(g.inOvernightWindow()).toBe(true);
    now = central(6, 29); expect(g.inOvernightWindow()).toBe(true);
    now = central(6, 30); expect(g.inOvernightWindow()).toBe(false);
    now = central(12, 0); expect(g.inOvernightWindow()).toBe(false);
  });

  it('handles a window that crosses midnight', () => {
    const db = openDb(':memory:');
    let now = 0;
    const s = { ...DEFAULT_SETTINGS, overnightWindow: { start: '22:00', end: '05:00', tz: 'UTC' } };
    const g = new Guard({ db, settings: () => s, now: () => now });
    now = Date.UTC(2026, 11, 1, 23, 0); expect(g.inOvernightWindow()).toBe(true);
    now = Date.UTC(2026, 11, 1, 4, 59); expect(g.inOvernightWindow()).toBe(true);
    now = Date.UTC(2026, 11, 1, 12, 0); expect(g.inOvernightWindow()).toBe(false);
  });
});

describe('announce', () => {
  it('phrases each kind of change', () => {
    expect(Guard.announce('essentials', { five_hour_pct: 20, seven_day_pct: 76 })).toBe("Usage is at 76% for the week. I'm switching to Essentials.");
    expect(Guard.announce('saver', { five_hour_pct: 52, seven_day_pct: 30 })).toBe("Usage is at 52% of the 5-hour limit. I'm switching to Saver.");
    expect(Guard.announce('saver', { five_hour_pct: 40, seven_day_pct: 66 }, 'essentials')).toBe("Usage is at 66% for the week. I'm switching back to Saver.");
    expect(Guard.announce('normal', { five_hour_pct: 30, seven_day_pct: 40 }, 'saver')).toBe("Usage is down to 30% of the 5-hour limit and 40% for the week. I'm switching back to Normal.");
    expect(Guard.announce('saver', { five_hour_pct: null, seven_day_pct: null })).toBe("I can't read usage right now, so I'm switching to Saver.");
  });
});

describe('pure mode functions and settings', () => {
  it('targetMode and nextMode', () => {
    const s = DEFAULT_SETTINGS;
    expect(targetMode(null, null, s)).toBe('saver');
    expect(targetMode(49, 54, s)).toBe('normal');
    expect(targetMode(null, 75, s)).toBe('router_only');
    expect(nextMode('saver', 47, 10, s)).toBe('saver');
    expect(nextMode('saver', 45, 10, s)).toBe('saver');
    expect(nextMode('saver', 44, 10, s)).toBe('normal');
    expect(nextMode('saver', 10, 50.5, s)).toBe('saver');
    expect(nextMode('saver', 10, 49.9, s)).toBe('normal');
    expect(nextMode('router_only', null, null, s)).toBe('saver');
  });

  let db: DB;
  beforeEach(() => { db = openDb(':memory:'); });

  it('loadGuardSettings reads the PUT /api/settings keys with defaults', () => {
    expect(loadGuardSettings(db, 'max5x')).toEqual({ ...DEFAULT_SETTINGS, plan: 'max5x' });
    setSetting(db, 'plan', JSON.stringify('max20x'));
    setSetting(db, 'guard.weeklyReservePct', JSON.stringify(30));
    setSetting(db, 'guard.thresholds', JSON.stringify({ saver5h: 40 }));
    setSetting(db, 'guard.overnightWindow', JSON.stringify({ start: '01:00', end: '05:00', tz: 'UTC' }));
    const s = loadGuardSettings(db, 'pro');
    expect(s.plan).toBe('max20x');
    expect(s.weeklyReservePct).toBe(30);
    expect(s.thresholds).toEqual({ ...DEFAULT_SETTINGS.thresholds, saver5h: 40 });
    expect(s.overnightWindow).toEqual({ start: '01:00', end: '05:00', tz: 'UTC' });
  });
});
