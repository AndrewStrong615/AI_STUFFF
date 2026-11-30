/** A short, soft two-note chime for "the brain is on it" (SPEC Section 5, within 300 ms). */
type Ctx = AudioContext;
let ctx: Ctx | null = null;

function context(): Ctx | null {
  if (ctx) return ctx;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const C = w.AudioContext ?? w.webkitAudioContext;
  if (!C) return null;
  try { ctx = new C(); } catch { ctx = null; }
  return ctx;
}

/** Call from a tap so iOS lets the chime play later. */
export function unlockAudio(): void {
  const c = context();
  if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
}

export function playChime(): void {
  const c = context();
  if (!c) return;
  try {
    const t = c.currentTime;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    gain.connect(c.destination);
    for (const [freq, at] of [[880, 0], [1320, 0.09]] as const) {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + at);
      osc.connect(gain);
      osc.start(t + at);
      osc.stop(t + 0.36);
    }
  } catch { /* audio is best effort */ }
}
