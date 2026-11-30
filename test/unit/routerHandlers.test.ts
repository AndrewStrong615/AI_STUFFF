import { describe, it, expect } from 'vitest';
import { makeTestApp, seedProjects } from '../helpers.js';

async function setup() {
  const t = await makeTestApp();
  seedProjects(t.app);
  return t;
}

describe('router handlers', () => {
  it('list speaks each project with its status', async () => {
    const { app } = await setup();
    app.core.store.upsertSession({ id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai', status: 'busy' });
    const r = await app.core.router.route("what's running");
    expect(r).toEqual({ handled: true, intent: 'list', text: 'You have 2 projects. Retina.ai is working and SAT Dive is stopped.' });
  });

  it('status reads the last report and how long ago', async () => {
    let now = Date.parse('2026-11-30T12:00:00Z');
    const t = await makeTestApp({ now: () => now });
    seedProjects(t.app);
    t.app.core.store.upsertSession({ id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai' });
    t.db.prepare("INSERT INTO updates (session_id, kind, priority, text, created_at) VALUES ('jw-retina','progress','low','Tests are passing','2026-11-30 11:55:00')").run();
    const r = await t.app.core.router.route("what's retina doing");
    expect(r).toMatchObject({ handled: true, text: 'Retina.ai, 5 minutes ago: Tests are passing' });
    now += 0;
  });

  it('ambiguous project asks which one without the brain', async () => {
    const { app, brain } = await setup();
    app.core.projectsSvc.add({ name: 'SAT Prep', repoUrl: 'x' });
    const r = await app.core.router.route('stop sat');
    expect(r).toEqual({ handled: true, intent: 'stop', text: 'Which one: SAT Dive or SAT Prep?' });
    expect(brain.calls).toBe(0);
  });

  it('approve with none, one and several pending', async () => {
    const { app } = await setup();
    expect((await app.core.router.route('yes')) as { text: string }).toMatchObject({ text: "There's nothing waiting for approval." });
    app.core.store.upsertSession({ id: 'jw-retina', kind: 'worker', project_slug: 'retina', label: 'Retina.ai' });
    app.core.store.addApproval({ request_id: 'r1', session_id: 'jw-retina', tool_name: 'Bash', description: 'Run curl example.com' });
    app.core.store.addApproval({ request_id: 'r2', session_id: 'jw-retina', tool_name: 'Bash', description: 'Delete build folder' });
    const ask = (await app.core.router.route('yes')) as { text: string };
    expect(ask.text).toMatch(/^Which one: 1 or 2\?/);
    expect(app.core.pendingApprovals()).toHaveLength(2);
  });

  it('send records the task and confirms', async () => {
    const { app } = await setup();
    const r = await app.core.router.route('tell retina to add setup steps');
    expect(r).toMatchObject({ handled: true, intent: 'send' });
    expect(app.core.store.tasksFor('jw-retina', ['queued'])[0]!.text).toBe('add setup steps');
  });

  it('repeat speaks the last thing JARVIS said', async () => {
    const { app } = await setup();
    app.core.say('Hello there.', 'text', 'router');
    expect(await app.core.router.route('repeat')).toMatchObject({ text: 'Hello there.' });
  });

  it('usage with no reading says unknown', async () => {
    const { app } = await setup();
    expect(await app.core.router.route('how much usage do i have')).toMatchObject({
      text: "I don't have a usage reading yet, so I'm treating it as unknown. I'm in Normal mode.",
    });
  });
});
