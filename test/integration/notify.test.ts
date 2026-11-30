import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestApp, listen, fakeBox, until, wsClient, login, SIMPLE_SCRIPT } from '../helpers.js';
import { Ntfy } from '../../server/src/notify/ntfy.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup) await c(); cleanup = []; await app?.fastify.close(); app = undefined; });

async function setup() {
  const posts: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetchFake = (async (url: string, init: RequestInit) => {
    posts.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  const ntfy = new Ntfy({ topic: 'topic-abcdefghijklmnopqrstuvwx', publicUrl: 'https://jarvis.tail.ts.net', fetch: fetchFake });
  const t = await makeTestApp({
    box: true, matchIntent, resolveProject, ntfy,
    git: { clone: async (_u, dir) => { mkdirSync(join(dir, '.git'), { recursive: true }); } },
  }, { PROJECTS_DIR: mkdtempSync(join(tmpdir(), 'jn-')), AUTO_CONFIRM_DEV_CHANNEL: 'true' });
  app = t.app;
  const port = await listen(app);
  const box = fakeBox(t, port, SIMPLE_SCRIPT);
  cleanup.push(box.closeAll);
  await app.core.addProject({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina' });
  return { ...t, port, posts };
}

describe('ntfy when away (Phase 4, R15)', () => {
  it('with no browser connected for 60 s, done POSTs to ntfy; started and progress do not', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to create HELLO.md');
    await until(() => t.posts.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(t.posts).toHaveLength(1);
    expect(t.posts[0]!.url).toBe('https://ntfy.sh/topic-abcdefghijklmnopqrstuvwx');
    expect(t.posts[0]!.body).toBe('Retina.ai finished. Created HELLO.md with one line.');
    expect(t.posts[0]!.headers).toMatchObject({ Click: 'https://jarvis.tail.ts.net/?project=retina' });
  });

  it('nothing is pushed while a browser is connected', async () => {
    const t = await setup();
    const b = await wsClient(t.port, await login(t.app));
    cleanup.push(() => b.close());
    await t.app.core.router.route('tell Retina to create HELLO.md');
    await until(() => t.app.core.store.updatesSince(0).some((u) => u.kind === 'done'));
    await new Promise((r) => setTimeout(r, 50));
    expect(t.posts).toEqual([]);
  });

  it('approvals push only "needs an approval. Open JARVIS."', async () => {
    const t = await setup();
    t.app.core.store.upsertSession({ id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai' });
    t.app.workers.onPermission({ sessionId: 'jw-retina', request_id: 'x1', tool_name: 'Bash', description: 'Run cat .env', input_preview: 'cat .env' });
    await until(() => t.posts.length === 1);
    expect(t.posts[0]!.body).toBe('Retina.ai needs an approval. Open JARVIS.');
    expect(t.posts[0]!.headers).toMatchObject({ Priority: 'high' });
  });
});
