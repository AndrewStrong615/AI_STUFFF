import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, TABLES } from '../../server/src/db/db.js';

describe('db boot', () => {
  it('an empty DATABASE_PATH creates all 9 tables with WAL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-db-'));
    const db = openDb(join(dir, 'nested', 'jarvis.db'));
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    expect(rows.map((r) => r.name).sort()).toEqual([...TABLES].sort());
    expect(TABLES).toHaveLength(9);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    db.close();
  });
  it('is idempotent across boots', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-db-'));
    const path = join(dir, 'j.db');
    openDb(path).close();
    expect(() => openDb(path).close()).not.toThrow();
  });
});
