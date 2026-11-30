import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceController } from '../../../web/src/voice/controller';
import type { RecognitionLike } from '../../../web/src/voice/Listener';
import type { SynthLike, UtteranceLike } from '../../../web/src/voice/Speaker';
import type { BrowserIn, BrowserOut } from '../../../web/src/protocol';

class FakeRec implements RecognitionLike {
  static last: FakeRec;
  continuous = false; interimResults = false; lang = '';
  onresult: RecognitionLike['onresult'] = null;
  onend: RecognitionLike['onend'] = null;
  onerror: RecognitionLike['onerror'] = null;
  running = false;
  constructor() { FakeRec.last = this; }
  start() { this.running = true; }
  stop() { this.running = false; this.onend?.({}); }
  abort() { this.stop(); }
  say(text: string) { this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: false })] }); }
}
class FakeSynth implements SynthLike {
  spoken: UtteranceLike[] = [];
  cancels = 0;
  speak(u: UtteranceLike) { this.spoken.push(u); }
  cancel() { this.cancels++; }
  getVoices() { return [{ name: 'Samantha', lang: 'en-US' }]; }
  finishAll() { while (this.spoken.length && this.spoken.at(-1)?.onend) { const u = this.spoken.at(-1)!; const n = this.spoken.length; u.onend?.({}); if (this.spoken.length === n) break; } }
}

function setup(mode: 'headphones' | 'speaker' = 'headphones') {
  const synth = new FakeSynth();
  const sent: BrowserIn[] = [];
  const chime = vi.fn();
  const v = new VoiceController({
    SR: FakeRec, synth, makeUtterance: (text) => ({ text, lang: '', voice: null, onend: null, onerror: null }),
    send: (m) => { sent.push(m); return true; }, chime, settings: { mode },
  });
  return { v, synth, sent, chime, rec: FakeRec.last, texts: () => synth.spoken.map((u) => u.text) };
}
const reply = (text: string, speak = true): BrowserOut => ({ type: 'assistant_text', text, speak, handled_by: 'router' });
const update = (kind: string, say: string, speak = true): BrowserOut => ({
  type: 'update', id: 1, session_id: 's', task_id: null, kind, priority: 'high', text: say, created_at: '', speak, say,
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('VoiceController', () => {
  it('sends voice transcripts as user_text channel voice and speaks the reply', () => {
    const { v, rec, sent, texts } = setup();
    v.tap();
    expect(v.view().orb).toBe('listening');
    rec.say("what's running");
    vi.advanceTimersByTime(1200);
    expect(sent).toEqual([{ type: 'user_text', text: "what's running", channel: 'voice' }]);
    v.handleServer(reply('You have 1 project. Retina.ai is stopped.'));
    expect(texts()).toEqual(['You have 1 project.']);
    expect(v.view().orb).toBe('speaking');
  });

  it('does not speak replies the server marks speak=false (typed messages)', () => {
    const { v, texts } = setup();
    v.handleServer(reply('typed answer', false));
    expect(texts()).toEqual([]);
  });

  it('headphones: an interim result with 2+ words stops JARVIS (barge-in)', () => {
    const { v, rec, synth, sent } = setup('headphones');
    v.tap();
    v.handleServer(reply('A long answer. With more.'));
    rec.say('wait');
    expect(synth.cancels).toBe(0);
    rec.say('wait stop');
    expect(synth.cancels).toBe(1);
    expect(sent).toContainEqual({ type: 'stop_speaking' });
    expect(v.view().orb).toBe('listening');
  });

  it('speaker mode: recognition pauses while JARVIS talks; tap stops and listens', () => {
    const { v, rec, synth } = setup('speaker');
    v.tap();
    expect(rec.running).toBe(true);
    v.handleServer(reply('Hello there.'));
    expect(rec.running).toBe(false);
    v.tap();
    expect(synth.cancels).toBe(1);
    expect(rec.running).toBe(true);
    expect(v.view().orb).toBe('listening');
  });

  it('brain requests chime, go amber, and say "Still thinking" once after 6 s', () => {
    const { v, rec, chime, texts } = setup();
    v.tap();
    rec.say('explain eigenvalues simply');
    vi.advanceTimersByTime(1200);
    v.handleServer({ type: 'assistant_text', text: '', speak: false, handled_by: 'brain', pending: true });
    expect(chime).toHaveBeenCalledTimes(1);
    expect(v.view().orb).toBe('thinking');
    vi.advanceTimersByTime(6000);
    expect(texts()).toEqual(['Still thinking']);
    vi.advanceTimersByTime(20_000);
    expect(texts()).toEqual(['Still thinking']);
  });

  it('a brain reply before 6 s cancels "Still thinking"', () => {
    const { v, rec, synth, texts } = setup();
    v.tap();
    rec.say('explain eigenvalues');
    vi.advanceTimersByTime(1200);
    v.handleServer({ type: 'assistant_text', text: '', speak: false, handled_by: 'brain', pending: true });
    v.handleServer({ type: 'assistant_text', text: 'Short answer.', speak: true, handled_by: 'brain' });
    synth.finishAll();
    vi.advanceTimersByTime(10_000);
    expect(texts()).toEqual(['Short answer.']);
  });

  it('speaks updates only with the mic on and speak=true, queued behind a reply and merged', () => {
    const { v, synth, texts } = setup();
    v.handleServer(update('done', 'Retina finished.'));
    expect(texts()).toEqual([]); // voice off
    v.tap();
    v.handleServer(update('progress', 'Tests running', false));
    expect(texts()).toEqual([]);
    v.handleServer(reply('Sure.'));
    v.handleServer(update('done', 'Retina finished.'));
    v.handleServer(update('blocked', 'SAT Dive is stuck.'));
    synth.finishAll();
    vi.advanceTimersByTime(1500);
    expect(texts()).toEqual(['Sure.', 'Retina finished, and SAT Dive is stuck.']);
  });
});
