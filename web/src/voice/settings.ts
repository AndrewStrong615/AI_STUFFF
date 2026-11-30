import { DEFAULT_SILENCE_MS } from './silence';

export type VoiceMode = 'headphones' | 'speaker';

export interface VoiceSettings {
  silenceMs: number;
  name: string | null;
  mode: VoiceMode;
}

/** Phones default to speaker mode (mic pauses while JARVIS talks); desktops to headphones. */
export function isPhone(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

/** Read voice.* from GET /api/state's `settings` (null = defaults). */
export function voiceSettings(state: unknown, userAgent = ''): VoiceSettings {
  const s = (state && typeof state === 'object' ? (state as { settings?: unknown }).settings : null) as Record<string, unknown> | null | undefined;
  const ms = s?.['voice.silenceMs'];
  const name = s?.['voice.name'];
  const mode = s?.['voice.mode'];
  return {
    silenceMs: typeof ms === 'number' && Number.isFinite(ms) && ms >= 300 && ms <= 10_000 ? ms : DEFAULT_SILENCE_MS,
    name: typeof name === 'string' && name.trim() ? name.trim() : null,
    mode: mode === 'headphones' || mode === 'speaker' ? mode : isPhone(userAgent) ? 'speaker' : 'headphones',
  };
}
