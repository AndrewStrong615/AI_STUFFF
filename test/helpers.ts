import { loadEnv, type Env } from '../server/src/env.js';
import { openDb } from '../server/src/db/db.js';
import { buildApp, type AppDeps } from '../server/src/app.js';
import { FakeSessionAdapter } from '../server/src/adapters/fakes/sessionAdapter.js';
import { FakeCloudAdapter } from '../server/src/adapters/fakes/cloudAdapter.js';

export function testEnv(over: Record<string, string> = {}): Env {
  return loadEnv({ DATABASE_PATH: ':memory:', SESSION_SECRET: 'test-secret-test-secret-test-secret', JARVIS_HUB_TOKEN: 'hubtoken', ...over });
}

export async function makeTestApp(over: Partial<AppDeps> = {}, envOver: Record<string, string> = {}) {
  const sessions = new FakeSessionAdapter();
  const cloud = new FakeCloudAdapter();
  const env = testEnv(envOver);
  const deps: AppDeps = {
    env, db: openDb(':memory:'), sessions, cloud,
    countTmux: async () => sessions.list().length,
    ...over,
  };
  const app = await buildApp(deps);
  return { app, sessions, cloud, db: deps.db, env };
}
