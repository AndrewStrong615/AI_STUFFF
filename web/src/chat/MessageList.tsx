import { useEffect, useRef } from 'react';
import type { ChatItem } from './store';

const UPDATE_STYLE: Record<string, string> = {
  urgent: 'border-amber-500/60 text-amber-200',
  high: 'border-sky-500/50 text-zinc-200',
  normal: 'border-zinc-700 text-zinc-300',
  low: 'border-zinc-800 text-zinc-500',
};

function UpdateLine({ item }: { item: Extract<ChatItem, { kind: 'update' }> }) {
  const u = item.update;
  const style = UPDATE_STYLE[u.priority] ?? UPDATE_STYLE.normal;
  const low = u.priority === 'low' || u.kind === 'progress';
  return (
    <li data-kind={u.kind} className={`border-l-2 pl-3 ${low ? 'text-xs' : 'text-sm'} ${style}`}>
      <span className="mr-2 text-[10px] uppercase tracking-wider opacity-70">{u.kind}</span>
      {u.text}
    </li>
  );
}

export function MessageList({ items, pending }: { items: ChatItem[]; pending: string | null }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [items.length, pending]);

  return (
    <ol className="flex flex-col gap-3 px-4 py-4" aria-live="polite">
      {items.length === 0 && !pending && (
        <li className="mt-16 text-center text-sm text-zinc-500">Say hello, or ask what your projects are up to.</li>
      )}
      {items.map((it) =>
        it.kind === 'update' ? (
          <UpdateLine key={it.key} item={it} />
        ) : (
          <li key={it.key} className={`flex ${it.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2 text-[15px] leading-snug ${
                it.role === 'user' ? 'rounded-br-sm bg-sky-700 text-white' : 'rounded-bl-sm bg-zinc-800 text-zinc-100'
              }`}
            >
              {it.text}
            </div>
          </li>
        ),
      )}
      {pending && (
        <li className="flex justify-start">
          <div className="rounded-2xl rounded-bl-sm bg-zinc-900 px-4 py-2 text-[15px] italic text-zinc-400">{pending}</div>
        </li>
      )}
      <div ref={endRef} />
    </ol>
  );
}
