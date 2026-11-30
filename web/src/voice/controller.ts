import type { BrowserIn, BrowserOut } from '../protocol';
import { Listener, type RecognitionCtor } from './Listener';
import type { OrbState } from './Orb';
import type { VoiceSettings } from './settings';
import { DEFAULT_SILENCE_MS } from './silence';
import { SpeakQueue } from './speakQueue';
import { Speaker, type SynthLike, type UtteranceLike } from './Speaker';
import { realTimers, type Timers } from './timers';

export const STILL_THINKING_MS = 6000;
export const STILL_THINKING_TEXT = 'Still thinking';
/** Headphone barge-in: an interim result with this many words stops JARVIS. */
export const BARGE_IN_WORDS = 2;

export interface VoiceView {
  supported: boolean;
  micOn: boolean;
  orb: OrbState;
  /** Live captions: what you are saying, or the sentence JARVIS is saying. */
  caption: string;
  captionFrom: 'user' | 'jarvis' | null;
  error: string | null;
}

export interface VoiceDeps {
  SR: RecognitionCtor | null;
  synth: SynthLike | null;
  makeUtterance: ((text: string) => UtteranceLike) | null;
  send(msg: BrowserIn): boolean;
  chime?(): void;
  timers?: Timers;
  settings?: Partial<VoiceSettings>;
  onChange?(v: VoiceView): void;
}

/**
 * Browser voice layer (SPEC Sections 5 and 8) without React: Listener in, Speaker out,
 * barge-in modes, the thinking chime + "Still thinking", and the update speaking queue.
 */
export class VoiceController {
  readonly listener: Listener | null;
  readonly speaker: Speaker | null;
  readonly queue: SpeakQueue;
  private settings: VoiceSettings;
  private readonly timers: Timers;
  private micOn = false;
  private speaking = false;
  private thinking = false;
  /** A voice request is waiting for its reply (chime, "Still thinking", amber orb). */
  private awaitingVoice = false;
  private stillTimer: unknown = null;
  private caption = '';
  private captionFrom: 'user' | 'jarvis' | null = null;
  private error: string | null = null;

  constructor(private readonly d: VoiceDeps) {
    this.timers = d.timers ?? realTimers;
    this.settings = { silenceMs: DEFAULT_SILENCE_MS, name: null, mode: 'headphones', ...d.settings };
    this.speaker = d.synth && d.makeUtterance
      ? new Speaker({
        synth: d.synth, makeUtterance: d.makeUtterance, voiceName: this.settings.name,
        onSpeaking: (on) => this.onSpeaking(on),
        onSentence: (s) => { this.caption = s; this.captionFrom = 'jarvis'; this.emit(); },
      })
      : null;
    this.queue = new SpeakQueue((text) => this.say(text), { timers: this.timers });
    this.listener = d.SR
      ? new Listener({
        SR: d.SR, silenceMs: this.settings.silenceMs, timers: this.timers,
        onSend: (text) => this.sendVoice(text),
        onInterim: (text, n) => this.onInterim(text, n),
        onUserSpeaking: (on) => this.queue.setUserSpeaking(on),
        onFatal: (e) => {
          this.micOn = false;
          this.error = e === 'not-allowed' || e === 'service-not-allowed'
            ? 'Microphone access was blocked. Allow it in the browser to talk to JARVIS.'
            : 'No microphone found.';
          this.emit();
        },
      })
      : null;
  }

  get supported(): boolean {
    return this.listener !== null;
  }

  get mode(): VoiceSettings['mode'] {
    return this.settings.mode;
  }

  view(): VoiceView {
    const orb: OrbState = this.speaking ? 'speaking' : this.thinking ? 'thinking' : this.micOn ? 'listening' : 'idle';
    return { supported: this.supported, micOn: this.micOn, orb, caption: this.caption, captionFrom: this.captionFrom, error: this.error };
  }

  applySettings(s: VoiceSettings): void {
    this.settings = s;
    if (this.listener) this.listener.silenceMs = s.silenceMs;
    if (this.speaker) this.speaker.voiceName = s.name;
    if (this.speaking) this.syncListener();
  }

  /** Tap the orb or press Space: always stops speech at once; otherwise toggles the mic. */
  tap(): void {
    if (this.speaking) {
      this.stopSpeaking();
      this.micOn = this.supported;
      this.error = null;
      this.listener?.start();
      this.emit();
      return;
    }
    if (this.micOn) this.micOff();
    else this.micOnNow();
  }

  micOnNow(): void {
    if (!this.listener) return;
    this.micOn = true;
    this.error = null;
    this.listener.start();
    this.emit();
  }

  micOff(): void {
    this.micOn = false;
    this.listener?.stop();
    this.queue.setUserSpeaking(false);
    if (this.captionFrom === 'user') { this.caption = ''; this.captionFrom = null; }
    this.emit();
  }

  /** stop(): speechSynthesis.cancel() + empty queue, and tell the server. */
  stopSpeaking(): void {
    if (!this.speaker) return;
    const was = this.speaker.speaking;
    this.speaker.stop();
    if (was) this.d.send({ type: 'stop_speaking' });
  }

  /** Feed every /ws message here. */
  handleServer(msg: BrowserOut): void {
    if (msg.type === 'assistant_text') {
      if (msg.pending) {
        if (msg.handled_by === 'brain' && this.awaitingVoice) this.startThinking();
        return;
      }
      this.endThinking();
      this.awaitingVoice = false;
      if (msg.speak) this.speakNow(msg.text);
      return;
    }
    if (msg.type === 'update') {
      const say = msg.say ?? msg.text;
      // Updates are spoken only when the server says so and voice is on (Section 6 "Text chat").
      if (!msg.speak || !this.micOn || !this.speaker) return;
      this.queue.push({ text: say, urgent: msg.kind === 'approval' || msg.kind === 'question' });
    }
  }

  dispose(): void {
    this.listener?.stop();
    this.speaker?.stop();
    this.queue.clear();
    this.endThinking();
  }

  private sendVoice(text: string): void {
    const ok = this.d.send({ type: 'user_text', text: text.slice(0, 4000), channel: 'voice' });
    if (ok) this.awaitingVoice = true;
    this.caption = text;
    this.captionFrom = 'user';
    this.emit();
  }

  private onInterim(text: string, wordCount: number): void {
    if (this.speaking && this.settings.mode === 'headphones' && wordCount >= BARGE_IN_WORDS) this.stopSpeaking();
    this.caption = text;
    this.captionFrom = 'user';
    this.emit();
  }

  private startThinking(): void {
    this.thinking = true;
    this.d.chime?.();
    if (this.stillTimer !== null) this.timers.clear(this.stillTimer);
    this.stillTimer = this.timers.set(() => {
      this.stillTimer = null;
      if (this.thinking) this.speakNow(STILL_THINKING_TEXT);
    }, STILL_THINKING_MS);
    this.emit();
  }

  private endThinking(): void {
    if (this.stillTimer !== null) this.timers.clear(this.stillTimer);
    this.stillTimer = null;
    if (this.thinking) { this.thinking = false; this.emit(); }
  }

  /** Replies to what you just said go straight out; updates go through the queue. */
  private speakNow(text: string): void {
    this.speaker?.speak(text);
  }

  private say(text: string): void {
    this.speaker?.speak(text);
    // Nothing speakable: tell the queue JARVIS is quiet again.
    if (!this.speaker?.speaking) this.queue.setSpeaking(false);
  }

  private onSpeaking(on: boolean): void {
    this.speaking = on;
    this.queue.setSpeaking(on);
    this.syncListener();
    this.emit();
  }

  /** Speaker mode pauses recognition while JARVIS talks; headphones keep it on. */
  private syncListener(): void {
    if (!this.listener || !this.micOn) return;
    if (this.speaking && this.settings.mode === 'speaker') this.listener.pause();
    else this.listener.resume();
  }

  private emit(): void {
    this.d.onChange?.(this.view());
  }
}
