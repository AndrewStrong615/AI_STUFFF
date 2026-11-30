import { loadEnv, ZeroCostError } from './env.js';
import { openDb } from './db/db.js';
import { buildApp } from './app.js';
import { TmuxSessionAdapter, listTmuxSessions } from './adapters/tmux.js';
import { CliCloudAdapter } from './adapters/cloudCli.js';
import { matchIntent } from './router/intents.js';
import { resolveProject } from './projects/resolve.js';

async function main(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof ZeroCostError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  const db = openDb(env.DATABASE_PATH);
  const sessions = new TmuxSessionAdapter({
    hubUrl: `ws://127.0.0.1:${env.PORT}/hub`, hubToken: env.JARVIS_HUB_TOKEN, remoteControl: true,
  });
  const app = await buildApp({
    env, db, sessions, cloud: new CliCloudAdapter(),
    matchIntent, resolveProject,
    countTmux: async () => (await listTmuxSessions()).length,
    logger: { level: env.LOG_LEVEL },
  });
  await app.fastify.listen({ port: env.PORT, host: env.HOST });
  app.supervisor.scheduleNightlyBrainRestart();
  void app.supervisor.ensureBrain();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
