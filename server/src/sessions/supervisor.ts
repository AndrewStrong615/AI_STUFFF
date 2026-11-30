import type { SessionAdapter } from '../adapters/types.js';
import type { Core } from '../core.js';
import type { Hub } from '../hub.js';
import { getSetting, setSetting } from '../db/db.js';
import { decide, type ScreenContext } from './screens.js';
import { recentContext, writeBrainFiles } from './brainFiles.js';

export interface SupervisorOptions {
  sessions: SessionAdapter;
  hub: Hub;
  core: Core;
  brainDir: string;
  /** install/brain/ templates; when set, CLAUDE.md is rewritten before each brain start. */
  brainTemplateDir?: string;
  userName?: string;
  autoConfirmDevChannel: boolean;
  /** Raise an alert to the user (update row + ntfy once Phase 4 lands). */
  alert: (sessionId: string, text: string) => void;
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void; error: (o: object, m: string) => void };
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Screen polling (Section 7.2): every 500 ms for 30 s. */
  pollMs?: number;
  startupTimeoutMs?: number;
}

export type StartupResult = 'ready' | 'needs_user' | 'unexpected' | 'timeout' | 'died';

const RC_SETTING = 'supervisor.remoteControlAnswered';

export class Supervisor {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private brainStarting?: Promise<StartupResult>;
  private nightlyTimer?: NodeJS.Timeout;

  constructor(readonly o: SupervisorOptions) {
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
  }

  private screenCtx(): ScreenContext {
    return {
      autoConfirmDevChannel: this.o.autoConfirmDevChannel,
      remoteControlAnswered: getSetting(this.o.core.store.db, RC_SETTING) === 'true',
    };
  }

  /** Reads the screen every 500 ms for up to 30 s and answers the startup screens. */
  async watchStartup(id: string): Promise<StartupResult> {
    const pollMs = this.o.pollMs ?? 500;
    const deadline = this.now() + (this.o.startupTimeoutMs ?? 30_000);
    let lastSig = '';
    let lastSentAt = 0;
    let attempts = 0;
    while (this.now() <= deadline) {
      if (!(await this.o.sessions.isRunning(id))) return 'died';
      const screen = await this.o.sessions.screen(id);
      const d = decide(screen, this.screenCtx());
      if (d.action === 'ready') return 'ready';
      if (d.action === 'keys') {
        const sig = `${d.note}|${screen}`;
        // A dialog can draw before it accepts input. If the same screen is still there 2 s after
        // the keys went in, send them again (up to 3 times).
        const stuck = sig === lastSig && this.now() - lastSentAt >= 2000 && attempts < 3;
        if (sig !== lastSig || stuck) {
          attempts = sig === lastSig ? attempts + 1 : 1;
          await this.o.sessions.keys(id, d.keys);
          this.o.log?.info({ id, keys: d.keys, attempt: attempts }, `supervisor: ${d.note}`);
          if (d.markRemoteControl) setSetting(this.o.core.store.db, RC_SETTING, 'true');
          lastSig = sig;
          lastSentAt = this.now();
        }
      } else if (d.action === 'alert') {
        if (d.reason === 'dev_channel_confirm_needed') {
          this.o.alert(id, `${this.label(id)} is waiting on the dev-channel warning. Confirm it over SSH: tmux attach -t ${tmuxName(id)}`);
          return 'needs_user';
        }
        this.o.log?.error({ id, screen }, 'supervisor: unexpected startup screen');
        this.o.alert(id, `${this.label(id)} is stuck on an unexpected screen. I saved it to the log.`);
        this.o.core.store.setSessionStatus(id, 'unknown');
        return 'unexpected';
      }
      await this.sleep(pollMs);
    }
    const screen = await this.o.sessions.screen(id).catch(() => '');
    this.o.log?.error({ id, screen }, 'supervisor: startup timed out');
    this.o.alert(id, `${this.label(id)} didn't finish starting. I saved the screen to the log.`);
    return 'timeout';
  }

  private label(id: string): string {
    if (id === 'brain') return 'The brain';
    return this.o.core.store.getSession(id)?.label ?? id;
  }

  // ---------- brain ----------

  async ensureBrain(): Promise<StartupResult> {
    if (this.brainStarting) return this.brainStarting;
    this.brainStarting = (async () => {
      try {
        this.o.core.store.upsertSession({ id: 'brain', kind: 'brain', label: 'JARVIS brain', status: 'starting' });
        if (!(await this.o.sessions.isRunning('brain'))) {
          if (this.o.brainTemplateDir) {
            writeBrainFiles({
              brainDir: this.o.brainDir, templateDir: this.o.brainTemplateDir, userName: this.o.userName ?? 'there',
              context: recentContext(this.o.core.store, this.o.core.projectsSvc),
            });
          }
          await this.o.sessions.start({ id: 'brain', cwd: this.o.brainDir, role: 'brain', model: 'sonnet', resume: false });
        }
        const r = await this.watchStartup('brain');
        this.o.core.store.setSessionStatus('brain', r === 'ready' ? 'idle' : r === 'died' ? 'failed' : 'unknown');
        this.o.core.bus.emit('state');
        return r;
      } finally {
        this.brainStarting = undefined;
      }
    })();
    return this.brainStarting;
  }

  /** Fresh context: stop and start again (token saver 4). */
  async restartBrain(reason: string): Promise<StartupResult> {
    this.o.log?.info({ reason }, 'supervisor: restarting the brain');
    await this.o.sessions.stop('brain');
    return this.ensureBrain();
  }

  /** Token saver 4: restart early when the brain's context passes 50%. */
  async onBrainContext(pct: number | null): Promise<void> {
    if (pct !== null && pct > 50) await this.restartBrain(`context at ${pct}%`);
  }

  /** Token saver 4: daily restart at 04:00 local time. */
  scheduleNightlyBrainRestart(): void {
    const next = msUntilLocal(4, 0, new Date(this.now()));
    this.nightlyTimer = setTimeout(() => {
      void this.restartBrain('nightly 04:00 restart').finally(() => this.scheduleNightlyBrainRestart());
    }, next);
    this.nightlyTimer.unref();
  }

  stop(): void {
    if (this.nightlyTimer) clearTimeout(this.nightlyTimer);
  }
}

export function tmuxName(id: string): string {
  return id === 'brain' ? 'jarvis-brain' : id;
}

/** Milliseconds from `now` until the next local hh:mm. */
export function msUntilLocal(h: number, m: number, now: Date): number {
  const t = new Date(now);
  t.setHours(h, m, 0, 0);
  if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1);
  return t.getTime() - now.getTime();
}
