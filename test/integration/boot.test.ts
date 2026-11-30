import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { API_KEY_ERROR } from '../../server/src/env.js';

describe('server boot', () => {
  it('starting with ANTHROPIC_API_KEY set exits with the Section 10.5 error', () => {
    const r = spawnSync('node_modules/.bin/tsx', ['server/src/index.ts'], {
      env: { ...process.env, ANTHROPIC_API_KEY: 'sk-ant-test', DATABASE_PATH: ':memory:' },
      encoding: 'utf8', timeout: 15000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(API_KEY_ERROR);
  });
});
