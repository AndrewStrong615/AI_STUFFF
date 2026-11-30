import { useState, type FormEvent, type KeyboardEvent } from 'react';

export function Composer({ onSend, disabled }: { onSend: (text: string) => boolean; disabled: boolean }) {
  const [text, setText] = useState('');

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || disabled) return;
    if (onSend(text)) setText('');
  }
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
  }

  return (
    <form onSubmit={submit} className="flex items-end gap-2 border-t border-zinc-800 bg-zinc-950 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <label className="flex-1">
        <span className="sr-only">Message JARVIS</span>
        <textarea
          rows={1}
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={disabled ? 'Reconnecting…' : 'Message JARVIS'}
          className="max-h-40 min-h-11 w-full resize-none rounded-2xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-base text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-500"
        />
      </label>
      <button
        type="submit"
        disabled={disabled || !text.trim()}
        className="h-11 shrink-0 rounded-full bg-sky-600 px-5 text-sm font-medium text-white disabled:opacity-40"
      >
        Send
      </button>
    </form>
  );
}
