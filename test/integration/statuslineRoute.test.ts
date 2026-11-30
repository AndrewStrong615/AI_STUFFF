import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { makeTestApp, listen, until } from '../helpers.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
afterEach(async () => { await app?.fastify.close(); app = undefined; });

describe('bin/statusline.js → /internal/statusline', () => {
  it('a real statusline payload lands as a usage sample and prints the short line', async () => {
    ({ app } = await makeTestApp());
    const port = await listen(app);
    const input = JSON.stringify({
      rate_limits: { five_hour: { used_percentage: 34, resets_at: 1764500000 }, seven_day: { used_percentage: 52, resets_at: 1764900000 } },
      context_window: { used_percentage: 18 },
    });
    const r = spawnSync(process.execPath, ['bin/statusline.js'], { input, encoding: 'utf8', env: { ...process.env, JARVIS_PORT: String(port), JARVIS_SESSION: 'brain' } });
    expect(r.stdout.trim()).toBe('5h 34% · wk 52% · ctx 18%');
    await until(() => (app!.deps.db.prepare('SELECT COUNT(*) AS n FROM usage_samples').get() as { n: number }).n === 1);
    expect(app.deps.db.prepare('SELECT session_id, five_hour_pct, seven_day_pct, context_pct FROM usage_samples').get())
      .toEqual({ session_id: 'brain', five_hour_pct: 34, seven_day_pct: 52, context_pct: 18 });
  });
});
