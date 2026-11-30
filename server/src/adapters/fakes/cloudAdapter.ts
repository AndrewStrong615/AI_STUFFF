import type { CloudAdapter } from '../types.js';

/** Records calls; returns canned results. Never runs `claude --cloud`. */
export class FakeCloudAdapter implements CloudAdapter {
  readonly starts: { cwd: string; task: string }[] = [];
  readonly sends: { sessionId: string; text: string }[] = [];
  readonly archived = new Set<string>();
  private n = 0;

  async start(p: { cwd: string; task: string }): Promise<{ sessionId: string; url: string }> {
    this.starts.push(p);
    const sessionId = `session_fake${++this.n}`;
    return { sessionId, url: `https://claude.ai/code/${sessionId}` };
  }
  async send(p: { sessionId: string; text: string }): Promise<{ ok: boolean; error?: string }> {
    this.sends.push(p);
    if (this.archived.has(p.sessionId)) return { ok: false, error: 'session is archived' };
    return { ok: true };
  }
}
