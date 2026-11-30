/**
 * Placeholder orb. Phase 5 adds Listener.ts, Speaker.ts and the live states
 * (listening blue pulse, thinking amber, speaking white). Text mode only for now.
 */
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

const COLORS: Record<OrbState, string> = {
  idle: 'bg-zinc-600',
  listening: 'bg-sky-500 animate-pulse',
  thinking: 'bg-amber-500',
  speaking: 'bg-white',
};

export function Orb({ state = 'idle', size = 'sm' }: { state?: OrbState; size?: 'sm' | 'lg' }) {
  const dim = size === 'lg' ? 'h-24 w-24' : 'h-7 w-7';
  return <span aria-label={`JARVIS is ${state}`} role="img" className={`inline-block shrink-0 rounded-full ${dim} ${COLORS[state]}`} />;
}
