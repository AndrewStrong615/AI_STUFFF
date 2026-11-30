import { mergeUpdates } from './sentences';
import { realTimers, type Timers } from './timers';

export interface QueuedUpdate {
  text: string;
  /** Approvals and questions: spoken as soon as the user stops talking, not merged. */
  urgent?: boolean;
}

export const FLUSH_AFTER_QUIET_MS = 1500;

/**
 * Update speaking queue (SPEC Section 8). Speaks only when the user isn't talking and
 * JARVIS isn't talking. Otherwise it queues and flushes 1.5 s after both are quiet,
 * joining 2+ queued updates into one sentence. Urgent ones go first, with no delay.
 */
export class SpeakQueue {
  private userSpeaking = false;
  private speaking = false;
  private items: QueuedUpdate[] = [];
  private timer: unknown = null;
  private readonly timers: Timers;
  private readonly flushMs: number;

  constructor(private readonly speak: (text: string) => void, o: { timers?: Timers; flushMs?: number } = {}) {
    this.timers = o.timers ?? realTimers;
    this.flushMs = o.flushMs ?? FLUSH_AFTER_QUIET_MS;
  }

  get quiet(): boolean {
    return !this.userSpeaking && !this.speaking;
  }

  get pending(): readonly QueuedUpdate[] {
    return this.items;
  }

  push(u: QueuedUpdate): void {
    if (!u.text.trim()) return;
    if (this.quiet && this.items.length === 0 && this.timer === null) {
      this.say(u.text);
      return;
    }
    this.items.push(u);
    this.schedule();
  }

  setUserSpeaking(on: boolean): void {
    if (this.userSpeaking === on) return;
    this.userSpeaking = on;
    this.schedule();
  }

  setSpeaking(on: boolean): void {
    if (this.speaking === on) return;
    this.speaking = on;
    this.schedule();
  }

  clear(): void {
    this.items = [];
    this.cancelTimer();
  }

  private say(text: string): void {
    // Mark ourselves speaking right away so a second push in the same tick queues.
    this.speaking = true;
    this.speak(text);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.cancelTimer();
    if (!this.quiet || this.items.length === 0) return;
    if (this.items.some((i) => i.urgent)) {
      this.flush();
      return;
    }
    this.timer = this.timers.set(() => { this.timer = null; this.flush(); }, this.flushMs);
  }

  private flush(): void {
    if (!this.quiet || this.items.length === 0) return;
    const urgent = this.items.filter((i) => i.urgent);
    if (urgent.length) {
      this.items = this.items.filter((i) => !i.urgent);
      this.say(urgent.map((i) => i.text.trim()).join(' '));
      return;
    }
    const text = mergeUpdates(this.items.map((i) => i.text));
    this.items = [];
    this.say(text);
  }
}
