import type { VoiceView } from './controller';
import { Orb } from './Orb';

const HINT: Record<VoiceView['orb'], string> = {
  idle: 'Tap the orb or press Space to talk',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Tap or press Space to stop',
};

/** Big orb with live captions under it (SPEC Section 5 "Screen"). */
export function VoicePanel({ view, onTap }: { view: VoiceView; onTap: () => void }) {
  const caption = view.micOn || view.orb === 'speaking' ? view.caption : '';
  return (
    <section aria-label="Voice" className="flex flex-col items-center gap-4 border-b border-zinc-900 px-4 py-6">
      <Orb size="lg" state={view.orb} micOn={view.micOn} onTap={onTap} />
      <p
        data-testid="caption" aria-live="polite"
        className={`min-h-12 max-w-full text-center text-lg leading-snug break-words ${view.captionFrom === 'user' ? 'text-sky-200' : 'text-zinc-100'}`}
      >
        {caption}
      </p>
      {view.error
        ? <p role="alert" className="text-center text-sm text-amber-300">{view.error}</p>
        : <p className="text-xs text-zinc-500">{HINT[view.orb]}</p>}
    </section>
  );
}
