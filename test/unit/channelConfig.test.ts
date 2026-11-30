import { describe, it, expect } from 'vitest';
import { readEnv } from '../../channel/src/config.js';
import { listTools } from '../../channel/src/tools.js';
import { ROLE_INSTRUCTIONS } from '../../channel/src/instructions.js';

const base = { JARVIS_HUB_URL: 'ws://127.0.0.1:8080/hub', JARVIS_HUB_TOKEN: 't' };

describe('jarvis-channel env', () => {
  it('needs role, hub url and token', () => {
    expect(readEnv({})).toEqual({ ok: false, error: 'missing JARVIS_ROLE, JARVIS_HUB_URL, JARVIS_HUB_TOKEN' });
    expect(readEnv({ ...base, JARVIS_ROLE: 'worker', JARVIS_HUB_TOKEN: '' })).toMatchObject({ ok: false, error: 'missing JARVIS_HUB_TOKEN' });
    expect(readEnv({ ...base, JARVIS_ROLE: 'admin' })).toMatchObject({ ok: false });
    expect(readEnv({ ...base, JARVIS_ROLE: 'worker', JARVIS_HUB_URL: 'http://x' })).toMatchObject({ ok: false });
  });
  it('a worker must name its session; brain and attached get defaults', () => {
    expect(readEnv({ ...base, JARVIS_ROLE: 'worker' })).toEqual({ ok: false, error: 'missing JARVIS_SESSION' });
    expect(readEnv({ ...base, JARVIS_ROLE: 'worker', JARVIS_SESSION: 'retina' }))
      .toEqual({ ok: true, config: { role: 'worker', session: 'retina', hubUrl: base.JARVIS_HUB_URL, hubToken: 't' } });
    expect(readEnv({ ...base, JARVIS_ROLE: 'brain' })).toMatchObject({ ok: true, config: { session: 'brain' } });
    expect(readEnv({ ...base, JARVIS_ROLE: 'attached', JARVIS_DEVICE: 'laptop' }, '/home/a/retina'))
      .toMatchObject({ ok: true, config: { role: 'attached', device: 'laptop', session: 'laptop:retina' } });
  });
});

describe('jarvis-channel tools and instructions', () => {
  it('lists report for workers and attached sessions', () => {
    for (const role of ['worker', 'attached'] as const) {
      const tools = listTools(role);
      expect(tools.map((t) => t.name)).toEqual(['report']);
      const s = tools[0]!.inputSchema as { properties: Record<string, { enum?: string[] }>; required: string[] };
      expect(Object.keys(s.properties)).toEqual(['kind', 'text', 'branch', 'pr_url']);
      expect(s.properties.kind!.enum).toEqual(['started', 'progress', 'done', 'blocked', 'question']);
      expect(s.required).toEqual(['kind', 'text']);
    }
  });
  it('lists the 10 brain tools of Section 6 with their argument names', () => {
    const tools = Object.fromEntries(listTools('brain').map((t) => {
      const s = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
      return [t.name, { args: Object.keys(s.properties ?? {}), required: s.required ?? [] }];
    }));
    expect(tools).toEqual({
      reply: { args: ['msg_id', 'text'], required: ['msg_id', 'text'] },
      list_sessions: { args: [], required: [] },
      project_status: { args: ['project'], required: ['project'] },
      send_to_project: { args: ['project', 'task', 'override'], required: ['project', 'task'] },
      stop_project: { args: ['project'], required: ['project'] },
      answer_approval: { args: ['approval_id', 'decision'], required: ['approval_id', 'decision'] },
      add_project: { args: ['name', 'repo_url', 'aliases'], required: ['name', 'repo_url'] },
      start_cloud_task: { args: ['project', 'task'], required: ['project', 'task'] },
      message_cloud_session: { args: ['session', 'text'], required: ['session', 'text'] },
      usage_status: { args: [], required: [] },
    });
    for (const t of listTools('brain')) expect(t.inputSchema.type).toBe('object');
  });
  it('worker instructions are the Section 7.1 text; attached adds a first line; brain answers via reply', () => {
    expect(ROLE_INSTRUCTIONS.worker.startsWith('Messages from JARVIS arrive as <channel source="jarvis" kind="task" msg_id="...">.')).toBe(true);
    expect(ROLE_INSTRUCTIONS.worker).toContain('A message with kind="wrap_up" means: stop starting new work, commit, push, and report done within 5 minutes.');
    expect(ROLE_INSTRUCTIONS.worker.split('\n')).toHaveLength(9);
    const [first, ...rest] = ROLE_INSTRUCTIONS.attached.split('\n');
    expect(first).toMatch(/attached .*another computer/);
    expect(rest.join('\n')).toBe(ROLE_INSTRUCTIONS.worker);
    expect(ROLE_INSTRUCTIONS.brain).toContain('reply(msg_id, text)');
  });
});
