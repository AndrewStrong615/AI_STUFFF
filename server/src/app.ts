import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync, readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { z } from 'zod';
import type { DB } from './db/db.js';
import { dbOk, getSetting, setSetting } from './db/db.js';
import type { Env } from './env.js';
import type { SessionAdapter, CloudAdapter } from './adapters/types.js';
import { Bus } from './bus.js';
import { Auth } from './auth.js';
import { Core, type GuardPort, type Workers } from './core.js';
import type { BrainPort } from './brain.js';
import { BrowserSockets } from './ws.js';
import type { IntentMatch, ProjectRef, ResolveResult } from './router/types.js';

export interface AppDeps {
  env: Env;
  db: DB;
  sessions: SessionAdapter;
  cloud: CloudAdapter;
  brain: BrainPort;
  matchIntent: (text: string) => IntentMatch | null;
  resolveProject: (query: string, projects: ProjectRef[]) => ResolveResult;
  countTmux: () => Promise<number>;
  workers?: Workers;
  guard?: GuardPort;
  bus?: Bus;
  logger?: boolean | object;
  now?: () => number;
}

export interface App {
  fastify: FastifyInstance;
  bus: Bus;
  core: Core;
  auth: Auth;
  browsers: BrowserSockets;
  deps: AppDeps;
  hubClients: () => number;
  /** Extra upgrade handlers by path (the hub registers /hub in Phase 2). */
  upgrades: Map<string, (req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void>;
}

const SETTINGS_KEYS = [
  'plan', 'voice.silenceMs', 'voice.name', 'voice.mode',
  'guard.weeklyReservePct', 'guard.overnightWindow', 'guard.thresholds',
] as const;

export async function buildApp(deps: AppDeps): Promise<App> {
  const fastify = Fastify({ logger: deps.logger ?? false, trustProxy: '127.0.0.1' });
  const bus = deps.bus ?? new Bus();
  const core = new Core({
    db: deps.db, bus, brain: deps.brain, matchIntent: deps.matchIntent, resolveProject: deps.resolveProject,
    workers: deps.workers, guard: deps.guard, now: deps.now,
  });
  const auth = new Auth({
    passphraseHash: deps.env.JARVIS_PASSPHRASE_HASH, sessionSecret: deps.env.SESSION_SECRET,
    secureCookie: deps.env.JARVIS_PUBLIC_URL.startsWith('https://'), now: deps.now,
  });
  const browsers = new BrowserSockets(core, deps.now);
  const app: App = { fastify, bus, core, auth, browsers, deps, hubClients: () => 0, upgrades: new Map() };

  await auth.register(fastify);

  fastify.get('/healthz', async () => ({
    ok: dbOk(deps.db),
    db: dbOk(deps.db),
    hub_clients: app.hubClients(),
    tmux_sessions: await deps.countTmux(),
    guard_mode: core.guard.mode(),
  }));

  fastify.get('/api/state', async () => {
    const u = core.usage();
    return {
      sessions: core.sessions(),
      projects: core.projectsSvc.list(),
      approvals: core.pendingApprovals(),
      usage: u,
      guard_mode: u.mode,
      muted_until: core.mutedUntil(),
    };
  });

  fastify.get('/api/messages', async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(50) }).parse(req.query);
    return { messages: core.store.recentMessages(q.limit) };
  });

  fastify.get('/api/updates', async (req) => {
    const q = z.object({ since: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    return { updates: core.store.updatesSince(q.since) };
  });

  fastify.post('/api/projects', async (req, reply) => {
    const b = z.object({ name: z.string().min(1).max(80), repoUrl: z.string().min(1), aliases: z.array(z.string()).optional() })
      .safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'invalid', issues: b.error.issues });
    try {
      const project = core.projectsSvc.add(b.data);
      bus.emit('state');
      return { ok: true, project };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  });

  fastify.put('/api/settings', async (req, reply) => {
    const b = z.record(z.string(), z.unknown()).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'invalid' });
    const unknown = Object.keys(b.data).filter((k) => !(SETTINGS_KEYS as readonly string[]).includes(k));
    if (unknown.length) return reply.code(400).send({ error: `unknown settings: ${unknown.join(', ')}` });
    for (const [k, v] of Object.entries(b.data)) setSetting(deps.db, k, JSON.stringify(v));
    bus.emit('state');
    return { ok: true, settings: Object.fromEntries(SETTINGS_KEYS.map((k) => [k, parseSetting(getSetting(deps.db, k))])) };
  });

  // /ws upgrade with cookie auth; other paths (e.g. /hub) are registered in app.upgrades.
  fastify.server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (path === '/ws') {
      if (!auth.checkUpgrade(fastify, req)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return;
      }
      browsers.handleUpgrade(req, socket, head);
      return;
    }
    const h = app.upgrades.get(path);
    if (h) return h(req, socket, head);
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  });

  serveWeb(fastify, deps.env.WEB_DIST);
  fastify.addHook('onClose', async () => browsers.close());
  return app;
}

function parseSetting(v: string | undefined): unknown {
  if (v === undefined) return null;
  try { return JSON.parse(v); } catch { return v; }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

/** Serves the built web app (SPA fallback to index.html). */
function serveWeb(fastify: FastifyInstance, dist: string): void {
  if (!dist || !existsSync(join(dist, 'index.html'))) return;
  fastify.setNotFoundHandler((req, reply) => {
    const urlPath = (req.url.split('?')[0] ?? '/');
    if (urlPath.startsWith('/api/') || urlPath.startsWith('/internal/')) return reply.code(404).send({ error: 'not_found' });
    const rel = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
    let file = join(dist, rel);
    if (!file.startsWith(dist) || !existsSync(file) || rel === '/' ) file = join(dist, 'index.html');
    const ext = file.slice(file.lastIndexOf('.'));
    try {
      return reply.type(MIME[ext] ?? 'application/octet-stream').send(readFileSync(file));
    } catch {
      return reply.type(MIME['.html']!).send(readFileSync(join(dist, 'index.html')));
    }
  });
}
