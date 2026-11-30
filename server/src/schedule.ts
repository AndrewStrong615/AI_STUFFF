import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from './db/db.js';
import { getSetting, setSetting } from './db/db.js';
import { zoned } from './guard/modes.js';

export interface DailyJob {
  name: string;
  /** Local time "HH:MM" in `tz`. */
  at: string;
  run: () => Promise<void> | void;
}

/**
 * Runs each job once per local day at its HH:MM (checked every 30 s). The last run day is kept
 * in settings so a restart doesn't run a job twice.
 */
export class DailyScheduler {
  private timer?: NodeJS.Timeout;
  constructor(private readonly o: { db: DB; tz: () => string; jobs: DailyJob[]; now?: () => number; log?: { error: (o: object, m: string) => void } }) {}

  async check(): Promise<string[]> {
    const now = (this.o.now ?? Date.now)();
    const z = zoned(now, this.o.tz());
    const day = `${z.y}-${String(z.mo).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`;
    const ran: string[] = [];
    for (const j of this.o.jobs) {
      const [h, m] = j.at.split(':').map(Number) as [number, number];
      const due = z.h > h || (z.h === h && z.mi >= m);
      const key = `schedule.${j.name}`;
      if (!due || getSetting(this.o.db, key) === day) continue;
      // Only run within an hour of the slot, so a box that was off all day doesn't fire stale jobs.
      const late = (z.h * 60 + z.mi) - (h * 60 + m);
      setSetting(this.o.db, key, day);
      if (late > 60) continue;
      try {
        await j.run();
        ran.push(j.name);
      } catch (err) {
        this.o.log?.error({ job: j.name, err: String(err) }, 'schedule: job failed');
      }
    }
    return ran;
  }

  start(ms = 30_000): void {
    this.timer = setInterval(() => void this.check(), ms);
    this.timer.unref();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

/** Section 11: nightly SQLite .backup into ~/jarvis-backups, keeping 7 copies. */
export async function backupDb(db: DB, dir: string, now: number, keep = 7): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const name = `jarvis-${new Date(now).toISOString().slice(0, 10)}.db`;
  const path = join(dir, name);
  await db.backup(path);
  const files = readdirSync(dir).filter((f) => /^jarvis-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) rmSync(join(dir, f));
  return path;
}

