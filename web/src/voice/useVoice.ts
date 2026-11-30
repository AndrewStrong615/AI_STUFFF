import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrowserIn, BrowserOut } from '../protocol';
import { playChime, unlockAudio } from './chime';
import { VoiceController, type VoiceView } from './controller';
import { getRecognition } from './Listener';
import type { VoiceSettings } from './settings';
import type { SynthLike, UtteranceLike } from './Speaker';

function browserSynth(): { synth: SynthLike | null; makeUtterance: ((t: string) => UtteranceLike) | null } {
  const w = window as unknown as { speechSynthesis?: SynthLike; SpeechSynthesisUtterance?: new (t: string) => UtteranceLike };
  if (!w.speechSynthesis || !w.SpeechSynthesisUtterance) return { synth: null, makeUtterance: null };
  const U = w.SpeechSynthesisUtterance;
  return { synth: w.speechSynthesis, makeUtterance: (t) => new U(t) };
}

/** React glue for VoiceController: one per chat screen. */
export function useVoice(send: (msg: BrowserIn) => boolean, settings: VoiceSettings) {
  const sendRef = useRef(send);
  sendRef.current = send;
  const [view, setView] = useState<VoiceView | null>(null);

  const ctl = useMemo(() => {
    const { synth, makeUtterance } = browserSynth();
    return new VoiceController({
      SR: getRecognition(window), synth, makeUtterance,
      send: (m) => sendRef.current(m), chime: playChime, settings,
      onChange: (v) => setView(v),
    });
    // Created once; settings changes flow through applySettings below.
  }, []);

  useEffect(() => { ctl.applySettings(settings); }, [ctl, settings]);
  useEffect(() => () => ctl.dispose(), [ctl]);

  const tap = useCallback(() => { unlockAudio(); ctl.tap(); }, [ctl]);
  const onServer = useCallback((m: BrowserOut) => ctl.handleServer(m), [ctl]);
  const micOff = useCallback(() => ctl.micOff(), [ctl]);

  return { view: view ?? ctl.view(), tap, onServer, micOff, controller: ctl };
}
