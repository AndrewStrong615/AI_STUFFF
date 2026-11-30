import WebSocket from 'ws';
import { randomUUID } from 'node:crypto';

export interface FakeClaudeOptions {
  url: string;
  token: string;
  role: 'brain' | 'worker' | 'attached';
  session: string;
  device?: string;
  cwd?: string;
}

export type ScriptStep =
  | { report: 'started' | 'progress' | 'done' | 'blocked' | 'question'; text: string; branch?: string; pr_url?: string }
  | { permission: { tool_name: string; description: string; input_preview?: string } }
  | { wait: number };

export const DEFAULT_WORKER_SCRIPT: ScriptStep[] = [
  { report: 'started', text: 'Plan: make the change on a new branch.' },
  { report: 'progress', text: 'Made the change, running tests.' },
  { permission: { tool_name: 'Bash', description: 'Run curl example.com', input_preview: 'curl example.com' } },
  { report: 'done', text: 'Added the change and tests. Everything passes.', branch: 'jarvis/fake-change' },
];

/**
 * Acts like a Claude Code session with jarvis-channel loaded, speaking the hub protocol
 * directly. As the brain it answers through `reply` with canned text; as a worker it plays a
 * script for every task. Uses zero Claude usage.
 */
export class FakeClaude {
  ws?: WebSocket;
  readonly messages: { id: string; kind: string; text: string }[] = [];
  readonly verdicts: { request_id: string; behavior: 'allow' | 'deny' }[] = [];
  private readonly pendingCalls = new Map<string, (r: unknown) => void>();
  private readonly verdictWaiters = new Map<string, (b: 'allow' | 'deny') => void>();
  /** Brain: canned answer. */
  answer: (text: string) => string = (t) => `Fake brain answer to: ${t.split('User now says: ').pop()}`;
  /** Worker: script played for each task message. Set to null to stay silent (tests "not responding"). */
  script: ScriptStep[] | null = DEFAULT_WORKER_SCRIPT;
  /** Called for every incoming message, before the built-in behaviour. */
  onMessage?: (m: { id: string; kind: string; text: string }) => void;
  scriptsDone = 0;
  /** Worker: answer wrap_up with a done report. */
  wrapUpReply = true;

  constructor(readonly opts: FakeClaudeOptions) {}

  async connect(): Promise<void> {
    const ws = new WebSocket(this.opts.url, { headers: { authorization: `Bearer ${this.opts.token}` } });
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.once('error', reject);
    });
    ws.on('message', (raw) => this.onRaw(raw.toString()));
    this.send({ type: 'hello', role: this.opts.role, session: this.opts.session, device: this.opts.device, cwd: this.opts.cwd ?? '/fake' });
    await new Promise((r) => setTimeout(r, 20));
  }

  private onRaw(raw: string): void {
    const m = JSON.parse(raw) as { type: string; [k: string]: unknown };
    if (m.type === 'tool_result') {
      this.pendingCalls.get(m.call_id as string)?.(m.result);
      this.pendingCalls.delete(m.call_id as string);
    } else if (m.type === 'verdict') {
      const v = { request_id: m.request_id as string, behavior: m.behavior as 'allow' | 'deny' };
      this.verdicts.push(v);
      this.verdictWaiters.get(v.request_id)?.(v.behavior);
    } else if (m.type === 'message') {
      const msg = { id: m.id as string, kind: m.kind as string, text: m.text as string };
      this.messages.push(msg);
      this.onMessage?.(msg);
      void this.behave(msg);
    }
  }

  private async behave(msg: { id: string; kind: string; text: string }): Promise<void> {
    if (this.opts.role === 'brain' && msg.kind === 'user') {
      await this.callTool('reply', { msg_id: msg.id, text: this.answer(msg.text) });
      return;
    }
    if (this.opts.role !== 'brain' && msg.kind === 'task' && this.script) await this.play(this.script);
    if (this.opts.role !== 'brain' && msg.kind === 'wrap_up' && this.wrapUpReply) {
      await this.callTool('report', { kind: 'done', text: 'Wrapped up as asked.', branch: 'jarvis/fake-change' });
    }
  }

  async play(script: ScriptStep[]): Promise<void> {
    for (const step of script) {
      if ('wait' in step) await new Promise((r) => setTimeout(r, step.wait));
      else if ('report' in step) await this.callTool('report', { kind: step.report, text: step.text, branch: step.branch, pr_url: step.pr_url });
      else await this.requestPermission(step.permission);
    }
    this.scriptsDone++;
  }

  /** Sends a permission request and waits for the verdict. */
  requestPermission(p: { tool_name: string; description: string; input_preview?: string }, requestId = randomUUID().slice(0, 8)): Promise<'allow' | 'deny'> {
    return new Promise((resolve) => {
      this.verdictWaiters.set(requestId, resolve);
      this.send({ type: 'permission_request', request_id: requestId, ...p });
    });
  }

  callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const call_id = randomUUID();
    return new Promise((resolve) => {
      this.pendingCalls.set(call_id, resolve);
      this.send({ type: 'tool_call', name, args, call_id });
    });
  }

  send(m: unknown): void {
    this.ws?.send(JSON.stringify(m));
  }
  close(): void {
    this.ws?.close();
  }
}
