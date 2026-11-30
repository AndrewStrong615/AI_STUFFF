import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTestApp, listen, fakeBox, SIMPLE_SCRIPT, until, fakeClaude, login } from '../helpers.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';
import { WORKER_SETTINGS } from '../../server/src/sessions/workers.js';
import type { App } from '../../server/src/app.js';

let app: App | undefined;
let cleanup: (() => void)[] = [];
afterEach(async () => {
  for (const c of cleanup) c();
  cleanup = [];
  await app?.fastify.close();
  app = undefined;
});

async function setup(env: Record<string, string> = {}, script = SIMPLE_SCRIPT) {
  const projectsDir = mkdtempSync(join(tmpdir(), 'jarvis-projects-'));
  const clones: { url: string; dir: string }[] = [];
  const prs: { repoUrl: string; branch: string; title: string }[] = [];
  let now = Date.parse('2026-11-30T12:00:00Z');
  const clock = { get: () => now, advance: (ms: number) => { now += ms; } };
  const t = await makeTestApp({
    box: true, matchIntent, resolveProject, now: () => now,
    git: { clone: async (url, dir) => { clones.push({ url, dir }); mkdirSync(join(dir, '.git'), { recursive: true }); } },
    prs: { open: async (p) => { prs.push(p); return { url: `https://github.com/me/retina/pull/${prs.length}` }; } },
  }, { PROJECTS_DIR: projectsDir, AUTO_CONFIRM_DEV_CHANNEL: 'true', JARVIS_PLAN: 'max5x', ...env });
  app = t.app;
  const port = await listen(app);
  const box = fakeBox(t, port, script);
  cleanup.push(box.closeAll);
  await app.core.addProject({ name: 'Retina.ai', repoUrl: 'https://github.com/me/retina', aliases: ['eye'] });
  return { ...t, port, box, clones, prs, clock, projectsDir };
}

const tasks = (a: App) => a.core.store.db.prepare('SELECT text, status, summary, branch, pr_url FROM tasks ORDER BY rowid').all();

describe('project sessions (Phase 3)', () => {
  it('adding a project clones it and writes the Section 7.2 settings.local.json (R14)', async () => {
    const t = await setup();
    expect(t.clones).toEqual([{ url: 'https://github.com/me/retina', dir: join(t.projectsDir, 'retina') }]);
    const settings = JSON.parse(readFileSync(join(t.projectsDir, 'retina', '.claude', 'settings.local.json'), 'utf8'));
    expect(settings).toEqual(WORKER_SETTINGS);
    expect(settings.permissions.defaultMode).toBe('acceptEdits');
    // add_project through the brain tool (voice path)
    const brain = await fakeClaude(t.port, { role: 'brain', session: 'brain' });
    cleanup.push(() => brain.close());
    expect(await brain.callTool('add_project', { name: 'SAT Dive', repo_url: 'github.com/me/sat-dive' })).toMatchObject({ ok: true, project: { slug: 'sat-dive' } });
    expect(t.clones.at(-1)!.dir).toBe(join(t.projectsDir, 'sat-dive'));
    // and through POST /api/projects
    const res = await t.app.fastify.inject({ method: 'POST', url: '/api/projects', headers: { cookie: await login(t.app) }, payload: { name: 'Third', repoUrl: 'https://github.com/me/third' } });
    expect(res.statusCode).toBe(200);
  });

  it('a task goes queued → sent → running → done, with summary, branch and PR saved (R7, R13)', async () => {
    const t = await setup();
    const statuses: string[] = [];
    t.app.bus.on('state', () => { const s = (tasks(t.app) as { status: string }[])[0]?.status; if (s && statuses.at(-1) !== s) statuses.push(s); });
    const r = await t.app.core.router.route('tell Retina to create HELLO.md with one line');
    expect(r).toMatchObject({ handled: true, text: 'Sent to Retina.ai.' });
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'done');
    expect(statuses).toEqual(expect.arrayContaining(['sent', 'done']));
    expect(tasks(t.app)).toEqual([{ text: 'create HELLO.md with one line', status: 'done', summary: 'Created HELLO.md with one line. Pushed the branch.', branch: 'jarvis/hello', pr_url: 'https://github.com/me/retina/pull/1' }]);
    expect(t.sessions.starts[0]).toMatchObject({ id: 'jw-retina', cwd: join(t.projectsDir, 'retina'), role: 'worker', model: 'sonnet', resume: false });
    expect(t.box.workers.get('jw-retina')!.messages[0]).toMatchObject({ kind: 'task', text: 'create HELLO.md with one line' });
    const kinds = t.app.core.store.updatesSince(0).map((u) => u.kind);
    expect(kinds).toEqual(['started', 'progress', 'done']);
    expect(await t.app.core.router.route("read me Retina's summary")).toMatchObject({ text: 'Retina.ai: Created HELLO.md with one line. Pushed the branch. The PR is https://github.com/me/retina/pull/1.' });
    expect(await t.app.core.router.route("what's Retina doing")).toMatchObject({ text: 'Retina.ai, just now: Created HELLO.md with one line. Pushed the branch.' });
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('idle');
  });

  it('the done update is spoken from the template with "PR opened"', async () => {
    const t = await setup();
    const said: string[] = [];
    t.app.bus.on('update', (u) => { if (u.say) said.push(u.say); });
    await t.app.core.router.route('tell Retina to create HELLO.md');
    await until(() => said.length === 3);
    expect(said).toEqual(['Retina.ai is on it.', 'Wrote HELLO.md.', 'Retina.ai finished. Created HELLO.md with one line. PR opened.']);
  });

  it('a second task waits for the first', async () => {
    const t = await setup({}, [{ report: 'started', text: 'on it' }, { wait: 150 }, { report: 'done', text: 'Done.', branch: 'jarvis/a' }]);
    await t.app.core.router.route('tell Retina to do task one');
    expect(await t.app.core.router.route('tell Retina to do task two')).toMatchObject({ text: 'Queued for Retina.ai. It starts when the current task is done.' });
    const w = t.box.workers.get('jw-retina')!;
    await until(() => w.messages.length === 1);
    expect(w.messages.filter((m) => m.kind === 'task')).toHaveLength(1);
    await until(() => w.messages.filter((m) => m.kind === 'task').length === 2, 3000);
    expect(w.messages[1]).toMatchObject({ text: 'do task two' });
    await until(() => (tasks(t.app) as { status: string }[]).every((x) => x.status === 'done'));
  });

  it('"Stop" sends Escape; a redirect sends Escape then the new task (R11)', async () => {
    const t = await setup({}, [{ report: 'started', text: 'on it' }]);
    await t.app.core.router.route('tell Retina to refactor everything');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'running');
    expect(await t.app.core.router.route('stop Retina')).toMatchObject({ text: 'Stopping Retina.ai.' });
    expect(t.sessions.sentKeys.at(-1)).toEqual({ id: 'jw-retina', keys: ['Escape'] });
    expect((tasks(t.app) as { status: string }[])[0]!.status).toBe('stopped');
    expect(await t.app.core.router.route('stop Retina')).toMatchObject({ text: "Retina.ai isn't running." });

    await t.app.core.router.route('tell Retina to write docs');
    await until(() => (tasks(t.app) as { status: string }[])[1]?.status === 'running');
    t.sessions.sentKeys.length = 0;
    expect(await t.app.core.router.route('tell Retina to stop and work on tests instead')).toMatchObject({ handled: true, intent: 'redirect' });
    expect(t.sessions.sentKeys[0]).toEqual({ id: 'jw-retina', keys: ['Escape'] });
    const w = t.box.workers.get('jw-retina')!;
    await until(() => w.messages.at(-1)?.text === 'work on tests');
    expect((tasks(t.app) as { status: string; text: string }[]).map((x) => [x.text, x.status])).toEqual([
      ['refactor everything', 'stopped'], ['write docs', 'stopped'], ['work on tests', expect.stringMatching(/^(sent|running)$/)],
    ]);
  });

  it('no report within 60 s retries once, then marks "not responding"', async () => {
    const t = await setup({}, null);
    await t.app.core.router.route('tell Retina to do something');
    const w = t.box.workers.get('jw-retina')!;
    await until(() => w.messages.length === 1);
    t.clock.advance(59_000); await t.app.workers.tick();
    expect(w.messages).toHaveLength(1);
    t.clock.advance(2_000); await t.app.workers.tick();
    await until(() => w.messages.length === 2);
    t.clock.advance(61_000); await t.app.workers.tick();
    const last = t.app.core.store.updatesSince(0).at(-1)!;
    expect(last).toMatchObject({ kind: 'blocked', text: 'not responding' });
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('unknown');
    expect(w.messages).toHaveLength(2);
  });

  it('a stopped project restarts with --continue (resume)', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to one');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'done');
    await t.sessions.stop('jw-retina');
    t.box.workers.get('jw-retina')!.close();
    await until(() => !t.app.hub.isConnected('jw-retina'));
    await t.app.core.router.route('tell Retina to two');
    expect(t.sessions.starts.map((s) => s.resume)).toEqual([false, true]);
  });

  it('idle for 2 hours types /exit', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to one');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'done');
    t.clock.advance(2 * 3600_000 + 1000);
    await t.app.workers.tick();
    expect(t.sessions.sentKeys.at(-1)).toEqual({ id: 'jw-retina', keys: ['/exit', 'Enter'] });
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('stopped');
  });

  it('context over 60% while idle: /compact before the next task', async () => {
    const t = await setup();
    await t.app.core.router.route('tell Retina to one');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'done');
    t.app.core.store.setContextPct('jw-retina', 72);
    (t.app.workers as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async () => {};
    await t.app.core.router.route('tell Retina to two');
    expect(t.sessions.sentKeys.map((k) => k.keys)).toContainEqual(['/compact', 'Enter']);
  });

  it('running longer than TASK_MAX_MINUTES sends wrap_up and asks to keep going', async () => {
    const t = await setup({ TASK_MAX_MINUTES: '40' }, [{ report: 'started', text: 'on it' }]);
    t.box.workers.get('jw-retina');
    await t.app.core.router.route('tell Retina to big job');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'running');
    const w = t.box.workers.get('jw-retina')!;
    w.wrapUpReply = false;
    t.clock.advance(40 * 60_000 + 1000);
    await t.app.workers.tick();
    await until(() => w.messages.some((m) => m.kind === 'wrap_up'));
    const q = t.app.core.store.updatesSince(0).at(-1)!;
    expect(q).toMatchObject({ kind: 'question', text: 'Retina.ai has run 40 minutes. Keep going?' });
    expect(t.app.core.pendingApprovals()).toHaveLength(1);
    expect(await t.app.core.router.route('yes')).toMatchObject({ text: expect.stringMatching(/^Allowed/) });
    await until(() => w.messages.some((m) => m.text.startsWith('The user says keep going')));
  });

  it('when the tmux session dies the task is marked failed and the user alerted', async () => {
    const t = await setup({}, [{ report: 'started', text: 'on it' }]);
    await t.app.core.router.route('tell Retina to work');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'running');
    t.sessions.kill('jw-retina');
    await t.app.workers.tick();
    expect((tasks(t.app) as { status: string }[])[0]!.status).toBe('failed');
    expect(t.app.core.store.updatesSince(0).at(-1)).toMatchObject({ kind: 'failed', priority: 'high' });
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('failed');
  });

  it('on boot, running jw-* sessions are adopted instead of started again', async () => {
    const t = await setup({}, [{ report: 'started', text: 'on it' }, { wait: 100 }, { report: 'done', text: 'Finished after restart.', branch: 'jarvis/x' }]);
    await t.app.core.router.route('tell Retina to work');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'running');
    await t.app.workers.adopt();
    expect(t.sessions.starts).toHaveLength(1);
    expect(t.app.core.store.getSession('jw-retina')!.status).toBe('busy');
    await until(() => (tasks(t.app) as { status: string }[])[0]?.status === 'done');
  });

  it('the Guard parallel limit queues tasks beyond the plan default (Max 5x = 2)', async () => {
    const t = await setup({}, [{ report: 'started', text: 'on it' }]);
    await t.app.core.addProject({ name: 'SAT Dive', repoUrl: 'https://github.com/me/sat' });
    await t.app.core.addProject({ name: 'Third', repoUrl: 'https://github.com/me/third' });
    expect(await t.app.core.router.route('tell Retina to a')).toMatchObject({ text: 'Sent to Retina.ai.' });
    expect(await t.app.core.router.route('tell SAT Dive to b')).toMatchObject({ text: 'Sent to SAT Dive.' });
    expect(await t.app.core.router.route('tell Third to c')).toMatchObject({ text: expect.stringMatching(/^Queued/) });
  });
});
