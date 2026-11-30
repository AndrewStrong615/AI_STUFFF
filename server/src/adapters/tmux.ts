import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { SessionAdapter } from './types.js';

const run = promisify(execFile);

export interface TmuxAdapterOptions {
  hubUrl: string;
  hubToken: string;
  /** Extra args after `claude`; flags are VERIFIED against `claude --help` at install. */
  remoteControl: boolean;
}

/** Real SessionAdapter: one named tmux session per Claude Code session (Section 7.2). */
export class TmuxSessionAdapter implements SessionAdapter {
  constructor(private readonly opts: TmuxAdapterOptions) {}

  buildCommand(s: { role: 'brain' | 'worker'; model: string; resume: boolean }): string {
    const parts = ['claude', '--model', s.model];
    if (s.role === 'worker' && this.opts.remoteControl) parts.push('--remote-control');
    if (s.resume) parts.push('--continue');
    parts.push('--dangerously-load-development-channels', 'server:jarvis');
    return parts.join(' ');
  }

  buildArgs(s: { id: string; cwd: string; role: 'brain' | 'worker'; model: string; resume: boolean }): string[] {
    const sessionName = s.id === 'brain' ? 'jarvis-brain' : s.id;
    const jarvisSession = s.role === 'brain' ? 'brain' : s.id.replace(/^jw-/, '');
    return [
      'new-session', '-d', '-s', sessionName, '-c', s.cwd,
      '-e', `JARVIS_ROLE=${s.role}`, '-e', `JARVIS_SESSION=${jarvisSession}`,
      '-e', `JARVIS_HUB_URL=${this.opts.hubUrl}`, '-e', `JARVIS_HUB_TOKEN=${this.opts.hubToken}`,
      this.buildCommand(s),
    ];
  }

  private name(id: string): string {
    return id === 'brain' ? 'jarvis-brain' : id;
  }

  async start(s: { id: string; cwd: string; role: 'brain' | 'worker'; model: string; resume: boolean }): Promise<void> {
    await run('tmux', this.buildArgs(s));
  }
  async isRunning(id: string): Promise<boolean> {
    try {
      await run('tmux', ['has-session', '-t', `=${this.name(id)}`]);
      return true;
    } catch {
      return false;
    }
  }
  async screen(id: string): Promise<string> {
    const { stdout } = await run('tmux', ['capture-pane', '-p', '-t', this.name(id)]);
    return stdout;
  }
  async keys(id: string, keys: string[]): Promise<void> {
    await run('tmux', ['send-keys', '-t', this.name(id), ...keys]);
  }
  async stop(id: string): Promise<void> {
    await run('tmux', ['kill-session', '-t', `=${this.name(id)}`]).catch(() => undefined);
  }
}

/** Lists tmux session names, or [] when no tmux server is running. */
export async function listTmuxSessions(): Promise<string[]> {
  try {
    const { stdout } = await run('tmux', ['list-sessions', '-F', '#{session_name}']);
    return stdout.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}
