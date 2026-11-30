import type { DB } from '../db/db.js';
import { readUsage } from './guard.js';
import { DEFAULT_SETTINGS, zoned } from './modes.js';

const DEFAULT_TZ = DEFAULT_SETTINGS.overnightWindow.tz;
const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day (YYYY-MM-DD) of `ms` in `tz`. session_minutes.day uses this format. */
export function localDay(ms: number, tz: string = DEFAULT_TZ): string {
  const z = zoned(ms, tz);
  return `${z.y}-${pad(z.mo)}-${pad(z.d)}`;
}

/** Epoch ms of local midnight that starts the day containing `ms` in `tz`. */
export function localMidnight(ms: number, tz: string = DEFAULT_TZ): number {
  const z = zoned(ms, tz);
  // Offset of tz from UTC at `ms`; good enough except in the hour around a DST switch.
  const asUtc = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi);
  const offset = asUtc - Math.floor(ms / 60_000) * 60_000;
  return Date.UTC(z.y, z.mo - 1, z.d) - offset;
}

/** Adds busy minutes for a session on its local day (for the supervisor to call). */
export function addBusyMinutes(db: DB, sessionId: string, minutes: number, now: number, tz: string = DEFAULT_TZ): void {
  db.prepare(
    `INSERT INTO session_minutes (session_id, day, busy_minutes) VALUES (?, ?, ?)
     ON CONFLICT(session_id, day) DO UPDATE SET busy_minutes = busy_minutes + excluded.busy_minutes`,
  ).run(sessionId, localDay(now, tz), minutes);
}

const fmtMin = (m: number) => {
  const r = Math.round(m);
  if (r < 60) return `${r} min`;
  const h = Math.floor(r / 60);
  const mm = r % 60;
  return mm ? `${h} h ${mm} min` : `${h} h`;
};

/** 21:00 daily report (token saver 10). */
export function dailyReport(o: { db: DB; now: number; tz?: string }): string {
  const tz = o.tz ?? DEFAULT_TZ;
  const u = readUsage(o.db, o.now);
  const lines: string[] = [];
  if (!u.known) lines.push('Usage: unknown (no reading in the last 30 minutes).');
  else {
    const f = u.five_hour_pct === null ? 'unknown' : `${Math.round(u.five_hour_pct)}%`;
    const w = u.seven_day_pct === null ? 'unknown' : `${Math.round(u.seven_day_pct)}%`;
    lines.push(`Usage: 5-hour ${f}, week ${w}.`);
  }

  const rows = o.db.prepare(
    `SELECT COALESCE(p.name, s.label, m.session_id) AS name, SUM(m.busy_minutes) AS minutes
       FROM session_minutes m
       LEFT JOIN sessions s ON s.id = m.session_id
       LEFT JOIN projects p ON p.slug = s.project_slug
      WHERE m.day = ? AND m.busy_minutes > 0
      GROUP BY name ORDER BY minutes DESC, name ASC`,
  ).all(localDay(o.now, tz)) as { name: string; minutes: number }[];
  lines.push(rows.length
    ? `Busy today: ${rows.map((r) => `${r.name} ${fmtMin(r.minutes)}`).join(', ')}.`
    : 'Busy today: no project sessions worked.');

  const start = sqlTime(localMidnight(o.now, tz));
  const { n } = o.db.prepare(
    `SELECT COUNT(*) AS n FROM messages WHERE handled_by = 'router' AND role = 'user' AND created_at >= ? AND created_at <= ?`,
  ).get(start, sqlTime(o.now)) as { n: number };
  lines.push(`The router answered ${n} ${n === 1 ? 'request' : 'requests'} for free today.`);
  return lines.join('\n');
}

/** 07:00 ntfy summary of overnight tasks that ran since `since` (SQLite datetime, UTC). */
export function overnightSummary(o: { db: DB; since: string }): string {
  const rows = o.db.prepare(
    `SELECT t.text, t.status, t.summary, t.pr_url, COALESCE(p.name, s.label, t.session_id) AS name
       FROM tasks t
       LEFT JOIN sessions s ON s.id = t.session_id
       LEFT JOIN projects p ON p.slug = s.project_slug
      WHERE t.overnight = 1 AND t.started_at IS NOT NULL AND (t.started_at >= ? OR t.finished_at >= ?)
      ORDER BY t.started_at ASC, t.rowid ASC`,
  ).all(o.since, o.since) as { text: string; status: string; summary: string | null; pr_url: string | null; name: string }[];
  if (!rows.length) return 'Nothing ran overnight.';
  const head = `${rows.length} overnight ${rows.length === 1 ? 'task' : 'tasks'} ran:`;
  const body = rows.map((r) => {
    const what = r.summary?.trim() || r.text;
    const pr = r.pr_url ? ` ${r.pr_url}` : '';
    return `- ${r.name}: ${what} (${r.status})${pr}`;
  });
  return [head, ...body].join('\n');
}
