import { splitSentences } from './sentences';

export interface VoiceLike { name: string; lang: string; default?: boolean }
export interface UtteranceLike {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  onend: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export interface SynthLike {
  speak(u: UtteranceLike): void;
  cancel(): void;
  getVoices(): VoiceLike[];
}

/** SPEC Section 5: voice.name, else the first English voice named Google, Samantha or Natural. */
export function pickVoice(voices: readonly VoiceLike[], name?: string | null): VoiceLike | null {
  if (name) {
    const exact = voices.find((v) => v.name === name) ?? voices.find((v) => v.name.toLowerCase().includes(name.toLowerCase()));
    if (exact) return exact;
  }
  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  return english.find((v) => /Google|Samantha|Natural/.test(v.name)) ?? english[0] ?? null;
}

export interface SpeakerOptions {
  synth: SynthLike;
  makeUtterance(text: string): UtteranceLike;
  voiceName?: string | null;
  /** true when the first sentence starts, false when the queue empties or stop() is called. */
  onSpeaking?(on: boolean): void;
  /** Each sentence as it starts, for live captions. */
  onSentence?(text: string): void;
}

/**
 * Speaks replies one sentence at a time. Each sentence is its own utterance, so stop()
 * (speechSynthesis.cancel() + empty queue) silences JARVIS immediately.
 */
export class Speaker {
  private queue: string[] = [];
  private current: UtteranceLike | null = null;
  voiceName: string | null;

  constructor(private readonly o: SpeakerOptions) {
    this.voiceName = o.voiceName ?? null;
  }

  get speaking(): boolean {
    return this.current !== null;
  }

  speak(text: string): void {
    const parts = splitSentences(text);
    if (!parts.length) return;
    this.queue.push(...parts);
    if (!this.current) this.next();
  }

  stop(): void {
    const was = this.current !== null;
    this.queue = [];
    this.current = null;
    try { this.o.synth.cancel(); } catch { /* ignore */ }
    if (was) this.o.onSpeaking?.(false);
  }

  private next(): void {
    const s = this.queue.shift();
    if (s === undefined) {
      const was = this.current !== null;
      this.current = null;
      if (was) this.o.onSpeaking?.(false);
      return;
    }
    const first = this.current === null;
    const u = this.o.makeUtterance(s);
    u.lang = 'en-US';
    let voices: VoiceLike[] = [];
    try { voices = this.o.synth.getVoices(); } catch { /* ignore */ }
    const v = pickVoice(voices, this.voiceName);
    if (v) { u.voice = v; u.lang = v.lang; }
    const done = () => { if (this.current === u) this.next(); };
    u.onend = done;
    u.onerror = done;
    this.current = u;
    if (first) this.o.onSpeaking?.(true);
    this.o.onSentence?.(s);
    this.o.synth.speak(u);
  }
}
