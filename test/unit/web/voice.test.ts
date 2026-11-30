import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFillerOnly, SilenceTimer, silenceDelayMs } from '../../../web/src/voice/silence';
import { mergeUpdates, splitSentences } from '../../../web/src/voice/sentences';
import { SpeakQueue } from '../../../web/src/voice/speakQueue';
import { pickVoice, Speaker, type SynthLike, type UtteranceLike } from '../../../web/src/voice/Speaker';
import { getRecognition, Listener, type RecognitionLike } from '../../../web/src/voice/Listener';
import { voiceSettings } from '../../../web/src/voice/settings';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('silence timer (R2)', () => {
  it('fires 1200 ms after the last result by default', () => {
    const sent: string[] = [];
    const t = new SilenceTimer({ onSend: (s) => sent.push(s) });
    t.update('what is running');
    vi.advanceTimersByTime(1199);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['what is running']);
  });

  it('restarts on every result', () => {
    const sent: string[] = [];
    const t = new SilenceTimer({ onSend: (s) => sent.push(s) });
    t.update('what is');
    vi.advanceTimersByTime(1000);
    t.update('what is running');
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(sent).toEqual(['what is running']);
  });

  it.each(['um', 'uh', 'and', 'but', 'so', 'or', 'the', 'to', 'because'])('waits 2000 ms after "%s"', (w) => {
    const sent: string[] = [];
    const t = new SilenceTimer({ onSend: (s) => sent.push(s) });
    t.update(`tell Retina to run the tests ${w}`);
    vi.advanceTimersByTime(1999);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(1);
  });

  it('ignores punctuation and case on the last word, and honours voice.silenceMs', () => {
    expect(silenceDelayMs('Tell Retina, AND…')).toBe(2000);
    expect(silenceDelayMs('Android')).toBe(1200);
    expect(silenceDelayMs('fix the bug', 1500)).toBe(1500);
    expect(silenceDelayMs('fix the bug and', 1500)).toBe(2000);
  });

  it('drops filler-only transcripts', () => {
    const sent: string[] = [];
    const dropped: string[] = [];
    const t = new SilenceTimer({ onSend: (s) => sent.push(s), onDrop: (s) => dropped.push(s) });
    for (const f of ['um', 'uh, um', 'Hmm.', 'and so', '  ']) {
      t.update(f);
      vi.advanceTimersByTime(2000);
    }
    expect(sent).toEqual([]);
    expect(dropped).toHaveLength(5);
    expect(isFillerOnly('um what is running')).toBe(false);
  });
});

describe('sentences', () => {
  it('splits on sentence ends but keeps names and numbers whole', () => {
    expect(splitSentences('You have 1 project. Retina.ai is stopped.')).toEqual(['You have 1 project.', 'Retina.ai is stopped.']);
    expect(splitSentences('It costs 3.5 dollars! Really? Yes\nok')).toEqual(['It costs 3.5 dollars!', 'Really?', 'Yes', 'ok']);
    expect(splitSentences('  ... ')).toEqual([]);
  });

  it('merges queued updates into one sentence', () => {
    expect(mergeUpdates(['Retina finished.', 'SAT Dive is stuck.'])).toBe('Retina finished, and SAT Dive is stuck.');
    expect(mergeUpdates(['A is on it.', 'B finished.', 'C stopped unexpectedly.'])).toBe('A is on it, B finished, and C stopped unexpectedly.');
    expect(mergeUpdates(['Only one.'])).toBe('Only one.');
  });
});

describe('speaking queue (Section 8)', () => {
  function setup() {
    const spoken: string[] = [];
    const q = new SpeakQueue((t) => spoken.push(t));
    return { q, spoken };
  }

  it('speaks at once when both are quiet', () => {
    const { q, spoken } = setup();
    q.push({ text: 'Retina finished.' });
    expect(spoken).toEqual(['Retina finished.']);
  });

  it('never speaks while the user is talking or JARVIS is talking', () => {
    const { q, spoken } = setup();
    q.setUserSpeaking(true);
    q.push({ text: 'Retina finished.' });
    q.push({ text: 'A has a question: which branch?', urgent: true });
    vi.advanceTimersByTime(10_000);
    expect(spoken).toEqual([]);
    q.setSpeaking(true); // JARVIS started replying
    q.setUserSpeaking(false);
    vi.advanceTimersByTime(10_000);
    expect(spoken).toEqual([]);
    q.setSpeaking(false);
    expect(spoken).toEqual(['A has a question: which branch?']);
  });

  it('flushes 1.5 s after both are quiet and merges queued updates', () => {
    const { q, spoken } = setup();
    q.setSpeaking(true);
    q.push({ text: 'Retina finished.' });
    q.push({ text: 'SAT Dive is stuck.' });
    q.setSpeaking(false);
    vi.advanceTimersByTime(1499);
    expect(spoken).toEqual([]);
    q.setUserSpeaking(true); // talking again resets the wait
    vi.advanceTimersByTime(5000);
    expect(spoken).toEqual([]);
    q.setUserSpeaking(false);
    vi.advanceTimersByTime(1500);
    expect(spoken).toEqual(['Retina finished, and SAT Dive is stuck.']);
    expect(q.pending).toHaveLength(0);
  });

  it('speaks approvals as soon as the user stops talking, then the rest', () => {
    const { q, spoken } = setup();
    q.setUserSpeaking(true);
    q.push({ text: 'Retina finished.' });
    q.push({ text: 'Retina wants to run npm test. Allow?', urgent: true });
    q.setUserSpeaking(false);
    expect(spoken).toEqual(['Retina wants to run npm test. Allow?']);
    q.setSpeaking(false);
    vi.advanceTimersByTime(1500);
    expect(spoken).toEqual(['Retina wants to run npm test. Allow?', 'Retina finished.']);
  });

  it('a second push in the same tick queues behind the first', () => {
    const { q, spoken } = setup();
    q.push({ text: 'A finished.' });
    q.push({ text: 'B finished.' });
    expect(spoken).toEqual(['A finished.']);
  });
});

class FakeSynth implements SynthLike {
  spoken: UtteranceLike[] = [];
  cancels = 0;
  voices = [{ name: 'Alex', lang: 'en-US' }, { name: 'Google Deutsch', lang: 'de-DE' }, { name: 'Google UK English Female', lang: 'en-GB' }];
  speak(u: UtteranceLike) { this.spoken.push(u); }
  cancel() { this.cancels++; }
  getVoices() { return this.voices; }
  end() { this.spoken.at(-1)?.onend?.({}); }
}
const makeUtterance = (text: string): UtteranceLike => ({ text, lang: '', voice: null, onend: null, onerror: null });

describe('Speaker', () => {
  it('picks voice.name, else the first English Google/Samantha/Natural voice', () => {
    const v = new FakeSynth().voices;
    expect(pickVoice(v)?.name).toBe('Google UK English Female');
    expect(pickVoice(v, 'Alex')?.name).toBe('Alex');
    expect(pickVoice([{ name: 'Alex', lang: 'en-US' }])?.name).toBe('Alex');
  });

  it('queues one utterance per sentence and stop() cancels and empties the queue', () => {
    const synth = new FakeSynth();
    const states: boolean[] = [];
    const s = new Speaker({ synth, makeUtterance, onSpeaking: (on) => states.push(on) });
    s.speak('One. Two. Three.');
    expect(synth.spoken.map((u) => u.text)).toEqual(['One.']);
    synth.end();
    expect(synth.spoken.map((u) => u.text)).toEqual(['One.', 'Two.']);
    s.stop();
    expect(synth.cancels).toBe(1);
    synth.end(); // a late onend from the cancelled utterance is ignored
    expect(synth.spoken).toHaveLength(2);
    expect(states).toEqual([true, false]);
    expect(s.speaking).toBe(false);
  });
});

class FakeRec implements RecognitionLike {
  static last: FakeRec;
  continuous = false; interimResults = false; lang = '';
  onresult: RecognitionLike['onresult'] = null;
  onend: RecognitionLike['onend'] = null;
  onerror: RecognitionLike['onerror'] = null;
  starts = 0; aborts = 0; running = false;
  results: ({ transcript: string }[] & { isFinal?: boolean })[] = [];
  constructor() { FakeRec.last = this; }
  start() { if (this.running) throw new Error('already started'); this.running = true; this.starts++; }
  stop() { this.running = false; this.results = []; this.onend?.({}); }
  abort() { this.aborts++; this.stop(); }
  say(text: string, isFinal = false) {
    const r = Object.assign([{ transcript: text }], { isFinal });
    const last = this.results.at(-1);
    if (last && !last.isFinal) this.results[this.results.length - 1] = r; else this.results.push(r);
    this.onresult?.({ results: this.results });
  }
}

describe('Listener', () => {
  it('finds SpeechRecognition or the webkit prefix, and null on Firefox', () => {
    expect(getRecognition({ webkitSpeechRecognition: FakeRec })).toBe(FakeRec);
    expect(getRecognition({})).toBeNull();
  });

  it('configures recognition, auto-sends after silence, clears, and restarts on onend', () => {
    const sent: string[] = [];
    const talking: boolean[] = [];
    const l = new Listener({ SR: FakeRec, onSend: (t) => sent.push(t), onUserSpeaking: (on) => talking.push(on) });
    const rec = FakeRec.last;
    expect([rec.continuous, rec.interimResults, rec.lang]).toEqual([true, true, 'en-US']);
    l.start();
    rec.say('what is');
    rec.say("what's running", true);
    vi.advanceTimersByTime(1200);
    expect(sent).toEqual(["what's running"]);
    expect(talking).toEqual([true, false]);
    // The next utterance in the same recognition session starts fresh.
    rec.say(' tell Retina to stop', true);
    vi.advanceTimersByTime(1200);
    expect(sent).toEqual(["what's running", 'tell Retina to stop']);
    // Chrome ends on its own: we start again.
    rec.running = false;
    rec.onend?.({});
    vi.advanceTimersByTime(100);
    expect(rec.starts).toBe(2);
    l.stop();
    vi.advanceTimersByTime(100);
    expect(rec.starts).toBe(2);
  });

  it('drops filler-only speech and pauses/resumes for speaker mode', () => {
    const sent: string[] = [];
    const l = new Listener({ SR: FakeRec, onSend: (t) => sent.push(t) });
    const rec = FakeRec.last;
    l.start();
    rec.say('um uh', true);
    vi.advanceTimersByTime(3000);
    expect(sent).toEqual([]);
    l.pause();
    expect(rec.running).toBe(false);
    vi.advanceTimersByTime(100);
    expect(rec.running).toBe(false);
    l.resume();
    expect(rec.running).toBe(true);
  });
});

describe('voice settings', () => {
  it('reads voice.* with defaults: headphones on desktop, speaker on phones', () => {
    expect(voiceSettings({ settings: {} }, 'Mozilla/5.0 (Macintosh)')).toEqual({ silenceMs: 1200, name: null, mode: 'headphones' });
    expect(voiceSettings({ settings: { 'voice.silenceMs': null } }, 'Mozilla/5.0 (iPhone)').mode).toBe('speaker');
    expect(voiceSettings({ settings: { 'voice.silenceMs': 1500, 'voice.name': 'Samantha', 'voice.mode': 'speaker' } }))
      .toEqual({ silenceMs: 1500, name: 'Samantha', mode: 'speaker' });
  });
});
