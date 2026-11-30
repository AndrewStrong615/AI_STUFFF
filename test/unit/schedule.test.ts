import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../server/src/db/db.js';
import { DailyScheduler, backupDb } from '../../server/src/schedule.js';

describe('daily jobs', () => {
  it('runs each job once per local day at its time, and skips stale slots', async () => {
    const db = openDb(':memory:');
    let now = Date.parse('2026-11-30T02:59:00Z'); // 20:59 Central
    const runs: string[] = [];
    const s = new DailyScheduler({ db, tz: () => 'America/Chicago', now: () => now, jobs: [
      { name: 'report', at: '21:00', run: () => { runs.push('report'); } },
      { name: 'summary', at: '07:00', run: () => { runs.push('summary'); } },
    ] });
    await s.check();
    expect(runs).toEqual([]);
    now += 60_000; // 21:00
    await s.check(); await s.check();
    expect(runs).toEqual(['report']);
    now = Date.parse('2026-11-30T13:05:00Z'); // 07:05 Central next day
    await s.check();
    expect(runs).toEqual(['report', 'summary']);
    now = Date.parse('2026-12-01T18:00:00Z'); // 12:00 Central, 07:00 slot is 5 hours stale
    await s.check();
    expect(runs).toEqual(['report', 'summary']);
  });

  it('backs up the database and keeps 7 copies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jb-'));
    for (let d = 1; d <= 8; d++) writeFileSync(join(dir, `jarvis-2026-11-0${d}.db`.replace('0' + d + '.db', String(d).padStart(2, '0') + '.db')), '');
    const db = openDb(join(dir, 'live.db'));
    await backupDb(db, dir, Date.parse('2026-11-30T09:30:00Z'));
    const files = readdirSync(dir).filter((f) => f.startsWith('jarvis-')).sort();
    expect(files).toHaveLength(7);
    expect(files.at(-1)).toBe('jarvis-2026-11-30.db');
  });
});
