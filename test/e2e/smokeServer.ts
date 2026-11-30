/** Fake-backed server for dry-running scripts/smoke-live.ts without Claude: tsx test/e2e/smokeServer.ts */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestApp, fakeBox, PASSPHRASE } from '../helpers.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';

const t = await makeTestApp({
  box: true, matchIntent, resolveProject,
  git: { clone: async (_u, dir) => { mkdirSync(join(dir, '.git'), { recursive: true }); } },
  prs: { open: async () => ({ url: 'https://github.com/me/jarvis-sandbox/pull/1' }) },
}, { PROJECTS_DIR: mkdtempSync(join(tmpdir(), 'smoke-')) });
await t.app.fastify.listen({ port: 18095, host: '127.0.0.1' });
fakeBox(t, 18095, [
  { report: 'started', text: 'Plan: add HELLO.md.' },
  { report: 'done', text: 'Created HELLO.md with one line.', branch: 'jarvis/hello' },
]);
console.log(`smoke server on 18095, passphrase: ${PASSPHRASE}`);
