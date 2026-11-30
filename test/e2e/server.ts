/**
 * Boots the real JARVIS server with fakes for Playwright: FakeBrain, FakeSessionAdapter,
 * real router and resolver, the built web app. Zero Claude usage.
 * Usage: tsx test/e2e/server.ts  (PORT defaults to 18090, passphrase "e2e-pass")
 */
import bcrypt from 'bcryptjs';
import { loadEnv } from '../../server/src/env.js';
import { openDb } from '../../server/src/db/db.js';
import { buildApp } from '../../server/src/app.js';
import { FakeSessionAdapter } from '../../server/src/adapters/fakes/sessionAdapter.js';
import { FakeCloudAdapter } from '../../server/src/adapters/fakes/cloudAdapter.js';
import { FakeBrain } from '../../server/src/adapters/fakes/fakeBrain.js';
import { QueueOnlyWorkers } from '../../server/src/core.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';

const port = Number(process.env.PORT ?? 18090);
const env = loadEnv({
  DATABASE_PATH: ':memory:', SESSION_SECRET: 'e2e-secret-e2e-secret-e2e-secret', JARVIS_HUB_TOKEN: 'e2e-hub',
  JARVIS_PASSPHRASE_HASH: bcrypt.hashSync('e2e-pass', 4), WEB_DIST: new URL('../../web/dist', import.meta.url).pathname,
});
const sessions = new FakeSessionAdapter();
const brain = new FakeBrain();
const app = await buildApp({
  env, db: openDb(':memory:'), sessions, cloud: new FakeCloudAdapter(), brain, matchIntent, resolveProject,
  countTmux: async () => 0,
});
app.core.workers = new QueueOnlyWorkers(app.core.store);
brain.reply = (id, text) => app.core.brainReply(id, text);
app.core.projectsSvc.add({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina', aliases: ['eye'] });
// Test hook: POST /e2e/update {kind, text} emits an update as if a session reported it.
app.fastify.post('/e2e/update', async (req) => {
  const b = req.body as { kind: string; text: string; session?: string };
  app.core.store.upsertSession({ id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai', status: 'busy' });
  app.workers.emitUpdate(b.session ?? 'jw-retina', null, b.kind, b.text);
  return { ok: true };
});
await app.fastify.listen({ port, host: '127.0.0.1' });
console.log(`e2e server on ${port}`);
