import { isFillerOnly, SilenceTimer, words } from './silence';
import { realTimers, type Timers } from './timers';

/** The subset of SpeechRecognition the Listener uses. */
export interface RecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: RecognitionEventLike) => void) | null;
  onend: ((ev: unknown) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export interface RecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}
export type RecognitionCtor = new () => RecognitionLike;

/** SPEC Section 5 step 1. Null on Firefox (no Web Speech recognition). */
export function getRecognition(w: unknown): RecognitionCtor | null {
  const g = w as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  return g?.SpeechRecognition ?? g?.webkitSpeechRecognition ?? null;
}

export interface ListenerOptions {
  SR: RecognitionCtor;
  silenceMs?: number;
  timers?: Timers;
  /** The finished utterance after the silence timer; caller sends it over /ws. */
  onSend(text: string): void;
  /** Every result with the unsent transcript so far and its word count (captions, barge-in). */
  onInterim?(text: string, wordCount: number): void;
  /** true while there is unsent speech, false once it was sent or dropped. */
  onUserSpeaking?(on: boolean): void;
  /** Mic permission refused, or another fatal error; the mic is turned off. */
  onFatal?(error: string): void;
}

const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture']);

/**
 * Wraps Web Speech recognition: continuous + interim, restart on Chrome's own onend while the
 * mic should be on, and auto-send after silence (SilenceTimer).
 */
export class Listener {
  private rec: RecognitionLike;
  private wantOn = false;
  private paused = false;
  private running = false;
  /** Results before this index were already sent (Section 5 step 5: clear the transcript). */
  private offset = 0;
  private seen = 0;
  private transcript = '';
  private talking = false;
  private restartTimer: unknown = null;
  private readonly timers: Timers;
  readonly silence: SilenceTimer;

  constructor(private readonly o: ListenerOptions) {
    this.timers = o.timers ?? realTimers;
    this.silence = new SilenceTimer({
      baseMs: o.silenceMs, timers: this.timers,
      onSend: (t) => { this.clear(); this.o.onSend(t); },
      onDrop: () => this.clear(),
    });
    const rec = new o.SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (ev) => this.onResult(ev);
    rec.onerror = (ev) => {
      if (ev?.error && FATAL.has(ev.error)) {
        this.wantOn = false;
        this.o.onFatal?.(ev.error);
      }
    };
    rec.onend = () => {
      this.running = false;
      this.offset = 0;
      this.seen = 0;
      // Chrome ends recognition on its own after a while; restart while the mic should be on.
      if (this.active) this.restartTimer = this.timers.set(() => { this.restartTimer = null; this.ensure(); }, 50);
    };
    this.rec = rec;
  }

  /** Mic wanted on and not paused for speaker mode. */
  get active(): boolean {
    return this.wantOn && !this.paused;
  }

  get on(): boolean {
    return this.wantOn;
  }

  set silenceMs(ms: number) {
    this.silence.baseMs = ms;
  }

  start(): void {
    this.wantOn = true;
    this.paused = false;
    this.ensure();
  }

  stop(): void {
    this.wantOn = false;
    this.halt();
  }

  /** Speaker mode: stop hearing while JARVIS talks, so it doesn't hear itself. */
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.halt();
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.ensure();
  }

  private halt(): void {
    this.silence.cancel();
    this.clear();
    if (this.restartTimer !== null) { this.timers.clear(this.restartTimer); this.restartTimer = null; }
    if (this.running) {
      try { this.rec.abort(); } catch { /* ignore */ }
    }
  }

  private ensure(): void {
    if (!this.active || this.running) return;
    try {
      this.rec.start();
      this.running = true;
    } catch {
      // start() throws if already started; onend will bring us back.
    }
  }

  private clear(): void {
    this.offset = this.seen;
    this.transcript = '';
    this.setTalking(false);
  }

  private setTalking(on: boolean): void {
    if (this.talking === on) return;
    this.talking = on;
    this.o.onUserSpeaking?.(on);
  }

  private onResult(ev: RecognitionEventLike): void {
    if (!this.active) return;
    const res = ev.results;
    this.seen = res.length;
    let text = '';
    for (let i = this.offset; i < res.length; i++) text += res[i]?.[0]?.transcript ?? '';
    text = text.replace(/\s+/g, ' ').trim();
    this.transcript = text;
    if (!text) return;
    this.setTalking(!isFillerOnly(text));
    this.o.onInterim?.(text, words(text).length);
    this.silence.update(text);
  }

  get currentTranscript(): string {
    return this.transcript;
  }
}
