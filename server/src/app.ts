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
import { Hub } from './hub.js';
import { HubBrain } from './hubBrain.js';
import { registerTools } from './brainTools.js';
import { Supervisor } from './sessions/supervisor.js';
import { WorkerSupervisor, type GitRunner, type PrOpener } from './sessions/workers.js';
import { StaticGuard } from './core.js';
import { Ntfy } from './notify/ntfy.js';
import type { IntentMatch, ProjectRef, ResolveResult } from './router/types.js';

export interface AppDeps {
  env: Env;
  db: DB;
  sessions: SessionAdapter;
  cloud: CloudAdapter;
  /** Defaults to the hub-backed brain. Tests may pass FakeBrain. */
  brain?: BrainPort;
  matchIntent: (text: string) => IntentMatch | null;
  resolveProject: (query: string, projects: ProjectRef[]) => ResolveResult;
  countTmux: () => Promise<number>;
  workers?: Workers;
  guard?: GuardPort;
  git?: GitRunner;
  prs?: PrOpener;
  ntfy?: Ntfy;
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
  hub: Hub;
  supervisor: Supervisor;
  workers: WorkerSupervisor;
  ntfy: Ntfy;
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
  const hub = new Hub({ token: deps.env.JARVIS_HUB_TOKEN, log: fastify.log });
  const core = new Core({
    db: deps.db, bus, brain: deps.brain ?? new HubBrain(hub), matchIntent: deps.matchIntent, resolveProject: deps.resolveProject,
    workers: deps.workers, guard: deps.guard ?? new StaticGuard(deps.env.JARVIS_PLAN), now: deps.now,
  });
  const auth = new Auth({
    passphraseHash: deps.env.JARVIS_PASSPHRASE_HASH, sessionSecret: deps.env.SESSION_SECRET,
    secureCookie: deps.env.JARVIS_PUBLIC_URL.startsWith('https://'), now: deps.now,
  });
  const browsers = new BrowserSockets(core, deps.now);
  // Supervisor alerts: a high-priority "blocked" update that is spoken and pushed like any other.
  let alertSink: (sessionId: string, text: string) => void = () => {};
  const alert = (sessionId: string, text: string) => alertSink(sessionId, text);
  const supervisor = new Supervisor({
    sessions: deps.sessions, hub, core, brainDir: deps.env.BRAIN_DIR,
    autoConfirmDevChannel: deps.env.AUTO_CONFIRM_DEV_CHANNEL, alert,
    brainTemplateDir: deps.env.BRAIN_TEMPLATE_DIR || undefined, userName: deps.env.USER_NAME, log: fastify.log, now: deps.now,
  });
  const workers = new WorkerSupervisor({
    sessions: deps.sessions, hub, core, supervisor, projectsDir: deps.env.PROJECTS_DIR,
    git: deps.git ?? { clone: async () => { throw new Error('git is not configured'); } },
    prs: deps.prs, taskMaxMinutes: deps.env.TASK_MAX_MINUTES, now: deps.now, log: fastify.log,
  });
  if (!deps.workers) core.workers = workers;
  const ntfy = deps.ntfy ?? new Ntfy({ topic: deps.env.NTFY_TOPIC, baseUrl: deps.env.NTFY_URL, publicUrl: deps.env.JARVIS_PUBLIC_URL, now: deps.now, log: fastify.log });
  alertSink = (sid, text) => {
    workers.emitUpdate(sid, null, 'blocked', text, { say: text, noPush: true });
    // Supervisor alerts (e.g. confirm the dev-channel warning over SSH) are always pushed.
    void ntfy.push({ title: `JARVIS · ${sid === 'brain' ? 'brain' : workers.projectName(sid)}`, body: text, priority: 'high' });
  };
  // Section 8 step 5: push when no browser has been connected for 60 s. If one left less than
  // 60 s ago, check again when the 60 s are up so a closed tab still gets the push (R15).
  const AWAY_MS = 60_000;
  bus.on('update', (u) => {
    if ((u as { noPush?: boolean }).noPush) return;
    const s = u.session_id ? core.store.getSession(u.session_id) : undefined;
    const p = {
      kind: u.kind, priority: u.priority, session_id: u.session_id, project: u.session_id ? workers.projectName(u.session_id) : 'JARVIS',
      slug: s?.project_slug ?? null, say: u.say ?? u.text,
    };
    const seen = (ms: number) => browsers.browserSeenWithin(ms);
    void ntfy.maybePush(p, seen).then((sent) => {
      if (sent || browsers.count() > 0) return;
      const wait = Math.max(0, AWAY_MS - (core.now() - browsers.lastConnectedAt)) + 50;
      setTimeout(() => { if (browsers.count() === 0) void ntfy.maybePush(p, seen); }, wait).unref();
    });
  });
  hub.on('permission_request', (p) => workers.onPermission(p));
  const app: App = { fastify, bus, core, auth, browsers, hub, supervisor, workers, ntfy, deps, hubClients: () => hub.count(), upgrades: new Map() };
  registerTools(hub, core);
  app.upgrades.set('/hub', (req, socket, head) => hub.handleUpgrade(req, socket, head));
  hub.on('connected', (c) => {
    if (c.role === 'brain') core.store.upsertSession({ id: 'brain', kind: 'brain', label: 'JARVIS brain', status: 'idle' });
    else if (c.role === 'attached') core.store.upsertSession({ id: c.sessionId, kind: 'attached', label: `${c.device ?? 'laptop'} · ${c.cwd ?? c.session}`, status: 'idle' });
    bus.emit('state');
  });
  hub.on('disconnected', (c) => {
    if (c.role !== 'worker') core.store.setSessionStatus(c.sessionId, 'stopped');
    bus.emit('state');
  });
  let brainRetry = 0;
  core.onBrainMissing = () => {
    if (deps.brain) return; // a test fake
    if (core.now() - brainRetry < 60_000) return;
    brainRetry = core.now();
    void supervisor.ensureBrain();
  };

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
      settings: Object.fromEntries(SETTINGS_KEYS.map((k) => [k, parseSetting(getSetting(deps.db, k))])),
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
      const project = await core.addProject(b.data);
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
  fastify.addHook('onClose', async () => { browsers.close(); hub.close(); supervisor.stop(); workers.stopTicking(); });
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
