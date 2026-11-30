import { describe, it, expect } from 'vitest';
import { makeTestApp } from '../helpers.js';

describe('/healthz', () => {
  it('reports ok, db, hub_clients, tmux_sessions, guard_mode', async () => {
    const { app } = await makeTestApp();
    const res = await app.fastify.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, db: true, hub_clients: 0, tmux_sessions: 0, guard_mode: 'normal' });
  });
});
