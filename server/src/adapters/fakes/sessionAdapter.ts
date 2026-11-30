import type { SessionAdapter } from '../types.js';

export type StartArgs = Parameters<SessionAdapter['start']>[0];

/**
 * In-memory SessionAdapter. Records every call; never runs tmux or claude.
 * `onStart` lets tests (or FakeClaude) attach behaviour when a session starts.
 */
export class FakeSessionAdapter implements SessionAdapter {
  readonly starts: StartArgs[] = [];
  readonly sentKeys: { id: string; keys: string[] }[] = [];
  readonly stops: string[] = [];
  readonly running = new Set<string>();
  readonly screens = new Map<string, string>();
  onStart?: (s: StartArgs) => void | Promise<void>;
  onKeys?: (id: string, keys: string[]) => void | Promise<void>;

  async start(s: StartArgs): Promise<void> {
    this.starts.push(s);
    this.running.add(s.id);
    await this.onStart?.(s);
  }
  async isRunning(id: string): Promise<boolean> {
    return this.running.has(id);
  }
  async screen(id: string): Promise<string> {
    return this.screens.get(id) ?? '';
  }
  async keys(id: string, keys: string[]): Promise<void> {
    this.sentKeys.push({ id, keys });
    await this.onKeys?.(id, keys);
  }
  async stop(id: string): Promise<void> {
    this.stops.push(id);
    this.running.delete(id);
  }
  /** Simulate the tmux session dying. */
  kill(id: string): void {
    this.running.delete(id);
  }
  list(): string[] {
    return [...this.running];
  }
}
