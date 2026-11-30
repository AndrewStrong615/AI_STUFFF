import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import bcrypt from 'bcryptjs';
import type { IncomingMessage } from 'node:http';

export const COOKIE_NAME = 'jarvis_session';
const COOKIE_MAX_AGE_S = 30 * 24 * 3600;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_TRIES = 5;

export interface AuthOptions {
  passphraseHash: string;
  sessionSecret: string;
  secureCookie: boolean;
  now?: () => number;
}

/** Section 10.6: bcrypt passphrase, signed httpOnly cookie for 30 days, 5 tries per 15 min. */
export class Auth {
  private readonly failures = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly opts: AuthOptions) {
    if (opts.sessionSecret.length < 16) throw new Error('SESSION_SECRET must be at least 16 characters');
    this.now = opts.now ?? Date.now;
  }

  async register(app: FastifyInstance): Promise<void> {
    await app.register(cookie, { secret: this.opts.sessionSecret });

    app.post('/api/login', async (req, reply) => {
      const ip = req.ip;
      if (this.blocked(ip)) return reply.code(429).send({ error: 'too_many_attempts' });
      const body = (req.body ?? {}) as { passphrase?: unknown };
      const pass = typeof body.passphrase === 'string' ? body.passphrase : '';
      const ok = this.opts.passphraseHash !== '' && pass !== '' && (await bcrypt.compare(pass, this.opts.passphraseHash));
      if (!ok) {
        this.recordFailure(ip);
        return reply.code(401).send({ error: 'bad_passphrase' });
      }
      this.failures.delete(ip);
      reply.setCookie(COOKIE_NAME, `v1.${this.now()}`, {
        signed: true, httpOnly: true, sameSite: 'strict', secure: this.opts.secureCookie, path: '/', maxAge: COOKIE_MAX_AGE_S,
      });
      return { ok: true };
    });

    app.post('/api/logout', async (_req, reply) => {
      reply.clearCookie(COOKIE_NAME, { path: '/' });
      return { ok: true };
    });

    // Every other /api route needs the cookie.
    app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
      const url = req.url.split('?')[0] ?? '';
      if (!url.startsWith('/api/') || url === '/api/login' || url === '/api/logout') return;
      if (!this.validCookie(req.cookies[COOKIE_NAME], (v) => req.unsignCookie(v))) {
        return reply.code(401).send({ error: 'unauthorized' });
      }
    });
  }

  /** For WebSocket upgrades, which bypass Fastify's hooks. */
  checkUpgrade(app: FastifyInstance, req: IncomingMessage): boolean {
    const header = req.headers.cookie;
    if (!header) return false;
    const parsed = app.parseCookie(header);
    return this.validCookie(parsed[COOKIE_NAME], (v) => app.unsignCookie(v));
  }

  private validCookie(raw: string | undefined, unsign: (v: string) => { valid: boolean; value: string | null }): boolean {
    if (!raw) return false;
    const u = unsign(raw);
    if (!u.valid || !u.value) return false;
    const m = /^v1\.(\d+)$/.exec(u.value);
    if (!m) return false;
    const issued = Number(m[1]);
    return this.now() - issued < COOKIE_MAX_AGE_S * 1000;
  }

  private recent(ip: string): number[] {
    const cutoff = this.now() - LOGIN_WINDOW_MS;
    const list = (this.failures.get(ip) ?? []).filter((t) => t > cutoff);
    this.failures.set(ip, list);
    return list;
  }
  private blocked(ip: string): boolean {
    return this.recent(ip).length >= LOGIN_MAX_TRIES;
  }
  private recordFailure(ip: string): void {
    this.recent(ip).push(this.now());
  }
}

export async function hashPassphrase(p: string): Promise<string> {
  return bcrypt.hash(p, 12);
}
