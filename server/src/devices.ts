import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from './db/db.js';

/**
 * Device tokens for attached laptops (Section 7.3, 10.6). Stored as SHA-256 hashes in the
 * settings table under `device.<name>`; the token itself is shown once.
 */
export class Devices {
  constructor(private readonly db: DB) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  create(name: string): { name: string; token: string } {
    const clean = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!clean) throw new Error('device name is empty');
    const token = randomBytes(32).toString('hex');
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`device.${clean}`, JSON.stringify({ hash: this.hash(token), created_at: new Date().toISOString() }));
    return { name: clean, token };
  }

  list(): { name: string; created_at: string }[] {
    const rows = this.db.prepare("SELECT key, value FROM settings WHERE key LIKE 'device.%'").all() as { key: string; value: string }[];
    return rows.map((r) => ({ name: r.key.slice(7), created_at: (JSON.parse(r.value) as { created_at: string }).created_at }));
  }

  revoke(name: string): boolean {
    return this.db.prepare('DELETE FROM settings WHERE key = ?').run(`device.${name}`).changes === 1;
  }

  /** Returns the device name for a valid token, else null. */
  check(token: string): string | null {
    const h = Buffer.from(this.hash(token));
    const rows = this.db.prepare("SELECT key, value FROM settings WHERE key LIKE 'device.%'").all() as { key: string; value: string }[];
    for (const r of rows) {
      const stored = Buffer.from((JSON.parse(r.value) as { hash: string }).hash);
      if (stored.length === h.length && timingSafeEqual(stored, h)) return r.key.slice(7);
    }
    return null;
  }
}
