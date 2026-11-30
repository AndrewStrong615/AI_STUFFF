import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CloudAdapter } from './types.js';

const run = promisify(execFile);

/**
 * Real CloudAdapter (Section 7.4). Output parsing is VERIFIED against the
 * installed `claude --help` before Phase 6's live check.
 */
export class CliCloudAdapter implements CloudAdapter {
  constructor(private readonly claudeBin = 'claude') {}

  async start(p: { cwd: string; task: string }): Promise<{ sessionId: string; url: string }> {
    const { stdout, stderr } = await run(this.claudeBin, ['--cloud', p.task], { cwd: p.cwd, timeout: 120_000 });
    return parseCloudStart(`${stdout}\n${stderr}`);
  }

  async send(p: { sessionId: string; text: string }): Promise<{ ok: boolean; error?: string }> {
    try {
      const { stdout } = await run(
        this.claudeBin, ['-p', p.text, '--cloud', p.sessionId, '--output-format', 'json'], { timeout: 120_000 },
      );
      return parseCloudSend(stdout);
    } catch (err) {
      const out = (err as { stdout?: string }).stdout;
      if (out) return parseCloudSend(out);
      return { ok: false, error: (err as Error).message };
    }
  }
}

export function parseCloudStart(output: string): { sessionId: string; url: string } {
  const url = output.match(/https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9_-]+)/);
  if (url?.[1]) return { sessionId: url[1], url: url[0] };
  const id = output.match(/\b(session_[A-Za-z0-9_-]+)\b/);
  if (id?.[1]) return { sessionId: id[1], url: `https://claude.ai/code/${id[1]}` };
  throw new Error(`could not find a cloud session id in: ${output.slice(0, 300)}`);
}

export function parseCloudSend(stdout: string): { ok: boolean; error?: string } {
  try {
    const j = JSON.parse(stdout) as { ok?: boolean; error?: string };
    return j.ok ? { ok: true } : { ok: false, error: j.error ?? 'unknown error' };
  } catch {
    return { ok: false, error: `unexpected output: ${stdout.slice(0, 200)}` };
  }
}
