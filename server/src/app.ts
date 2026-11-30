import Fastify, { type FastifyInstance } from 'fastify';
import type { DB } from './db/db.js';
import { dbOk } from './db/db.js';
import type { Env } from './env.js';
import type { SessionAdapter, CloudAdapter } from './adapters/types.js';
import { Bus } from './bus.js';

export interface AppDeps {
  env: Env;
  db: DB;
  sessions: SessionAdapter;
  cloud: CloudAdapter;
  countTmux: () => Promise<number>;
  bus?: Bus;
  logger?: boolean | object;
}

export interface App {
  fastify: FastifyInstance;
  bus: Bus;
  deps: AppDeps;
  hubClients: () => number;
  guardMode: () => string;
}

export async function buildApp(deps: AppDeps): Promise<App> {
  const fastify = Fastify({ logger: deps.logger ?? false });
  const bus = deps.bus ?? new Bus();
  const app: App = { fastify, bus, deps, hubClients: () => 0, guardMode: () => 'normal' };

  fastify.get('/healthz', async () => ({
    ok: dbOk(deps.db),
    db: dbOk(deps.db),
    hub_clients: app.hubClients(),
    tmux_sessions: await deps.countTmux(),
    guard_mode: app.guardMode(),
  }));

  return app;
}
