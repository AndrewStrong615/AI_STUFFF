import { describe, it, expect } from 'vitest';
import { openDb, type DB } from '../../server/src/db/db.js';
import { Guard } from '../../server/src/guard/guard.js';
import { DEFAULT_SETTINGS } from '../../server/src/guard/modes.js';
import { addBusyMinutes, dailyReport, localDay, overnightSummary } from '../../server/src/guard/report.js';

// 2026-11-30 21:00 Central (CST, UTC-6) = 2026-12-01 03:00 UTC.
const NINE_PM = Date.UTC(2026, 11, 1, 3, 0, 0);
const sql = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

function seed(db: DB) {
  db.prepare("INSERT INTO projects (slug, name, repo_url) VALUES ('retina', 'Retina', 'x'), ('notes', 'Notes', 'y')").run();
  db.prepare("INSERT INTO sessions (id, kind, project_slug, label) VALUES ('jw-retina', 'worker', 'retina', 'Retina'), ('jw-notes', 'worker', 'notes', 'Notes')").run();
}

describe('dailyReport (21:00)', () => {
  it('reports 5h and weekly %, busy minutes per project, and free router answers today', () => {
    const db = openDb(':memory:');
    seed(db);
    const g = new Guard({ db, settings: () => DEFAULT_SETTINGS, now: () => NINE_PM - 60_000 });
    g.ingest({ session_id: 'brain', five_hour_pct: 34.4, five_hour_resets_at: null, seven_day_pct: 52, seven_day_resets_at: null, context_pct: 18 });

    addBusyMinutes(db, 'jw-retina', 50, NINE_PM);
    addBusyMinutes(db, 'jw-retina', 45, NINE_PM);
    addBusyMinutes(db, 'jw-notes', 12, NINE_PM);
    // Yesterday's minutes don't count.
    addBusyMinutes(db, 'jw-notes', 99, NINE_PM - 86_400_000);

    const msg = db.prepare('INSERT INTO messages (role, channel, handled_by, content, created_at) VALUES (?, ?, ?, ?, ?)');
    const today = NINE_PM - 3 * 3_600_000;
    msg.run('user', 'web', 'router', "what's running", sql(today));
    msg.run('user', 'web', 'router', 'repeat', sql(today));
    msg.run('assistant', 'web', 'router', 'Nothing is running.', sql(today));
    msg.run('user', 'web', 'brain', 'plan my week', sql(today));
    // 23:30 UTC on Nov 30 is 17:30 Central the same day → counts; 05:00 UTC Nov 30 is 23:00 Central Nov 29 → doesn't.
    msg.run('user', 'web', 'router', 'stop notes', sql(Date.UTC(2026, 10, 30, 23, 30)));
    msg.run('user', 'web', 'router', 'old', sql(Date.UTC(2026, 10, 30, 5, 0)));

    expect(localDay(NINE_PM)).toBe('2026-11-30');
    expect(dailyReport({ db, now: NINE_PM })).toBe([
      'Usage: 5-hour 34%, week 52%.',
      'Busy today: Retina 1 h 35 min, Notes 12 min.',
      'The router answered 3 requests for free today.',
    ].join('\n'));
  });

  it('says unknown and nothing busy on a quiet day', () => {
    const db = openDb(':memory:');
    expect(dailyReport({ db, now: NINE_PM })).toBe([
      'Usage: unknown (no reading in the last 30 minutes).',
      'Busy today: no project sessions worked.',
      'The router answered 0 requests for free today.',
    ].join('\n'));
  });
});

describe('overnightSummary (07:00)', () => {
  it('lists overnight tasks that ran since the given time', () => {
    const db = openDb(':memory:');
    seed(db);
    const t = db.prepare('INSERT INTO tasks (id, session_id, text, status, overnight, summary, pr_url, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    t.run('a', 'jw-retina', 'write tests for the parser', 'done', 1, 'Added 14 parser tests', 'https://github.com/x/y/pull/3', '2026-12-01 06:40:00', '2026-12-01 07:10:00');
    t.run('b', 'jw-notes', 'tidy the README', 'failed', 1, null, null, '2026-12-01 08:00:00', '2026-12-01 08:05:00');
    t.run('c', 'jw-notes', 'daytime task', 'done', 0, null, null, '2026-12-01 07:00:00', '2026-12-01 07:30:00');
    t.run('d', 'jw-retina', 'last week', 'done', 1, null, null, '2026-11-20 07:00:00', '2026-11-20 07:30:00');
    t.run('e', 'jw-retina', 'still queued', 'queued', 1, null, null, null, null);

    expect(overnightSummary({ db, since: '2026-12-01 06:00:00' })).toBe([
      '2 overnight tasks ran:',
      '- Retina: Added 14 parser tests (done) https://github.com/x/y/pull/3',
      '- Notes: tidy the README (failed)',
    ].join('\n'));
  });

  it('says so when nothing ran', () => {
    const db = openDb(':memory:');
    expect(overnightSummary({ db, since: '2026-12-01 06:00:00' })).toBe('Nothing ran overnight.');
  });
});
