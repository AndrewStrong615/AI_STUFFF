/**
 * The orb (SPEC Section 5 "Screen"): idle grey, listening blue pulse, thinking amber,
 * speaking white. The large orb is a button: tap it to talk, or to stop JARVIS at once.
 */
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

const COLORS: Record<OrbState, string> = {
  idle: 'bg-zinc-600',
  listening: 'bg-sky-500 animate-pulse shadow-[0_0_48px_8px_rgba(14,165,233,0.45)]',
  thinking: 'bg-amber-500 shadow-[0_0_40px_6px_rgba(245,158,11,0.35)]',
  speaking: 'bg-white shadow-[0_0_48px_10px_rgba(255,255,255,0.35)]',
};

const ACTION: Record<OrbState, string> = {
  idle: 'Start listening',
  listening: 'Stop listening',
  thinking: 'Stop listening',
  speaking: 'Stop speaking',
};

export function Orb({ state = 'idle', size = 'sm', onTap, micOn }: {
  state?: OrbState; size?: 'sm' | 'lg'; onTap?: () => void; micOn?: boolean;
}) {
  const dim = size === 'lg' ? 'h-36 w-36 sm:h-44 sm:w-44' : 'h-7 w-7';
  const cls = `inline-block shrink-0 rounded-full transition-colors duration-200 ${dim} ${COLORS[state]}`;
  if (!onTap) return <span aria-label={`JARVIS is ${state}`} role="img" data-state={state} className={cls} />;
  const action = state === 'thinking' && !micOn ? 'Start listening' : ACTION[state];
  return (
    <button
      type="button" onClick={onTap} data-state={state}
      aria-label={action} aria-pressed={micOn}
      className={`${cls} outline-none focus-visible:ring-4 focus-visible:ring-sky-400/60`}
    />
  );
}
