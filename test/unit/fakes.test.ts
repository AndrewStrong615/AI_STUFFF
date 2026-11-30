import { describe, it, expect } from 'vitest';
import { FakeSessionAdapter } from '../../server/src/adapters/fakes/sessionAdapter.js';
import { FakeCloudAdapter } from '../../server/src/adapters/fakes/cloudAdapter.js';
import { TmuxSessionAdapter } from '../../server/src/adapters/tmux.js';
import { parseCloudSend, parseCloudStart } from '../../server/src/adapters/cloudCli.js';

describe('adapters', () => {
  it('FakeSessionAdapter records lifecycle', async () => {
    const a = new FakeSessionAdapter();
    await a.start({ id: 'jw-retina', cwd: '/x', role: 'worker', model: 'sonnet', resume: false });
    expect(await a.isRunning('jw-retina')).toBe(true);
    await a.keys('jw-retina', ['Escape']);
    await a.stop('jw-retina');
    expect(await a.isRunning('jw-retina')).toBe(false);
    expect(a.sentKeys).toEqual([{ id: 'jw-retina', keys: ['Escape'] }]);
  });
  it('FakeCloudAdapter records calls and reports archived sessions', async () => {
    const c = new FakeCloudAdapter();
    const { sessionId } = await c.start({ cwd: '/x', task: 't' });
    expect(await c.send({ sessionId, text: 'hi' })).toEqual({ ok: true });
    c.archived.add(sessionId);
    expect((await c.send({ sessionId, text: 'hi' })).ok).toBe(false);
  });
  it('tmux adapter builds the Section 7.2 start command', () => {
    const t = new TmuxSessionAdapter({ hubUrl: 'ws://127.0.0.1:8080/hub', hubToken: 'tok', remoteControl: true });
    const args = t.buildArgs({ id: 'jw-retina', cwd: '/home/jarvis/projects/retina', role: 'worker', model: 'sonnet', resume: false });
    expect(args).toEqual([
      'new-session', '-d', '-s', 'jw-retina', '-c', '/home/jarvis/projects/retina',
      '-e', 'JARVIS_ROLE=worker', '-e', 'JARVIS_SESSION=retina',
      '-e', 'JARVIS_HUB_URL=ws://127.0.0.1:8080/hub', '-e', 'JARVIS_HUB_TOKEN=tok',
      'claude --model sonnet --remote-control --dangerously-load-development-channels server:jarvis',
    ]);
    const brain = t.buildArgs({ id: 'brain', cwd: '/b', role: 'brain', model: 'sonnet', resume: true });
    expect(brain[3]).toBe('jarvis-brain');
    expect(brain.at(-1)).toBe('claude --model sonnet --continue --dangerously-load-development-channels server:jarvis');
  });
  it('cloud CLI output parsing', () => {
    expect(parseCloudStart('Started https://claude.ai/code/session_01ABC')).toEqual({ sessionId: 'session_01ABC', url: 'https://claude.ai/code/session_01ABC' });
    expect(parseCloudSend('{"ok":false,"session_id":"x","error":"archived"}')).toEqual({ ok: false, error: 'archived' });
    expect(parseCloudSend('{"ok":true,"session_id":"x","url":"u"}')).toEqual({ ok: true });
  });
});
