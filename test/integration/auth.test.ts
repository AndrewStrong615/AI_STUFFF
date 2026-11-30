import { describe, it, expect, afterEach } from 'vitest';
import { makeTestApp, listen, wsClient, login, PASSPHRASE } from '../helpers.js';
import type { App } from '../../server/src/app.js';

const API_ROUTES: [string, string][] = [
  ['GET', '/api/state'], ['GET', '/api/messages?limit=50'], ['GET', '/api/updates?since=0'],
  ['POST', '/api/projects'], ['POST', '/api/cloud-sessions'], ['POST', '/api/devices'], ['PUT', '/api/settings'],
];

let app: App | undefined;
afterEach(async () => { await app?.fastify.close(); app = undefined; });

describe('auth (R17)', () => {
  it('every /api route refuses without the cookie', async () => {
    ({ app } = await makeTestApp());
    for (const [method, url] of API_ROUTES) {
      const res = await app.fastify.inject({ method: method as 'GET', url, payload: method === 'GET' ? undefined : {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('a forged or tampered cookie is refused', async () => {
    ({ app } = await makeTestApp());
    const res = await app.fastify.inject({ method: 'GET', url: '/api/state', headers: { cookie: 'jarvis_session=v1.123.fake' } });
    expect(res.statusCode).toBe(401);
  });

  it('/ws refuses without the cookie and accepts with it', async () => {
    ({ app } = await makeTestApp());
    const port = await listen(app);
    await expect(wsClient(port)).rejects.toThrow(/401/);
    const cookie = await login(app);
    const c = await wsClient(port, cookie);
    const state = await c.next((m) => m.type === 'state');
    expect(state).toMatchObject({ sessions: [], approvals: [] });
    c.close();
  });

  it('login sets an httpOnly cookie that opens the API', async () => {
    ({ app } = await makeTestApp());
    const res = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { passphrase: PASSPHRASE } });
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === 'jarvis_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.maxAge).toBe(30 * 24 * 3600);
    const ok = await app.fastify.inject({ method: 'GET', url: '/api/state', headers: { cookie: `jarvis_session=${c.value}` } });
    expect(ok.statusCode).toBe(200);
  });

  it('the 6th bad login in 15 minutes returns 429', async () => {
    let now = 1_000_000;
    ({ app } = await makeTestApp({ now: () => now }));
    for (let i = 0; i < 5; i++) {
      const r = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { passphrase: 'wrong' } });
      expect(r.statusCode).toBe(401);
    }
    const sixth = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { passphrase: PASSPHRASE } });
    expect(sixth.statusCode).toBe(429);
    now += 15 * 60 * 1000 + 1;
    const later = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { passphrase: PASSPHRASE } });
    expect(later.statusCode).toBe(200);
  });

  it('cookies expire after 30 days', async () => {
    let now = 1_000_000;
    ({ app } = await makeTestApp({ now: () => now }));
    const cookie = await login(app);
    now += 31 * 24 * 3600 * 1000;
    const res = await app.fastify.inject({ method: 'GET', url: '/api/state', headers: { cookie } });
    expect(res.statusCode).toBe(401);
  });
});
