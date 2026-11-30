export interface SessionAdapter {                  // real: tmux + claude CLI; fake: FakeClaude
  start(s: { id: string; cwd: string; role: 'brain' | 'worker'; model: string; resume: boolean }): Promise<void>;
  isRunning(id: string): Promise<boolean>;
  screen(id: string): Promise<string>;             // tmux capture-pane -p
  keys(id: string, keys: string[]): Promise<void>; // tmux send-keys
  stop(id: string): Promise<void>;
}

export interface CloudAdapter {                    // real: claude --cloud; fake: records calls
  start(p: { cwd: string; task: string }): Promise<{ sessionId: string; url: string }>;
  send(p: { sessionId: string; text: string }): Promise<{ ok: boolean; error?: string }>;
}
