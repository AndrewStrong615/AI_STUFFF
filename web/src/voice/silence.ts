import { realTimers, type Timers } from './timers';

/** SPEC Section 5: a pause after one of these words waits 2000 ms instead of the default. */
export const PAUSE_WORDS: ReadonlySet<string> = new Set(['um', 'uh', 'and', 'but', 'so', 'or', 'the', 'to', 'because']);
/** Sounds that carry no meaning on their own. */
const FILLERS: ReadonlySet<string> = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'ah', 'hm', 'hmm', 'mm', 'mhm']);

export const DEFAULT_SILENCE_MS = 1200;
export const PAUSE_WORD_SILENCE_MS = 2000;

export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

/** True when the transcript ends on a filler or joining word ("and…", "um…"). */
export function endsOnPauseWord(text: string): boolean {
  const last = words(text).at(-1);
  return last !== undefined && PAUSE_WORDS.has(last);
}

/** How long to wait after the last result before sending. */
export function silenceDelayMs(text: string, baseMs: number = DEFAULT_SILENCE_MS): number {
  return endsOnPauseWord(text) ? Math.max(PAUSE_WORD_SILENCE_MS, baseMs) : baseMs;
}

/** A transcript made only of filler/joining words ("um", "uh so") is never sent. */
export function isFillerOnly(text: string): boolean {
  return words(text).every((w) => FILLERS.has(w) || PAUSE_WORDS.has(w));
}

export interface SilenceTimerOptions {
  baseMs?: number;
  timers?: Timers;
  /** Called with the trimmed transcript when the timer fires and it is worth sending. */
  onSend(text: string): void;
  /** Called instead of onSend when the transcript was empty or filler-only. */
  onDrop?(text: string): void;
}

/** Auto-send: restart on every result; fire after 1200 ms (2000 ms after a pause word) of silence. */
export class SilenceTimer {
  private timer: unknown = null;
  baseMs: number;
  private readonly timers: Timers;

  constructor(private readonly o: SilenceTimerOptions) {
    this.baseMs = o.baseMs ?? DEFAULT_SILENCE_MS;
    this.timers = o.timers ?? realTimers;
  }

  /** Call on every recognition result with the full unsent transcript. */
  update(transcript: string): void {
    this.cancel();
    this.timer = this.timers.set(() => this.fire(transcript), silenceDelayMs(transcript, this.baseMs));
  }

  cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  get armed(): boolean {
    return this.timer !== null;
  }

  private fire(transcript: string): void {
    this.timer = null;
    const t = transcript.trim().replace(/\s+/g, ' ');
    if (!t || isFillerOnly(t)) this.o.onDrop?.(t);
    else this.o.onSend(t);
  }
}
