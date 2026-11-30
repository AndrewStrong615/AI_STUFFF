import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../api';
import type { BrowserIn, BrowserOut } from '../protocol';
import { ProjectsDrawer } from '../projects/ProjectsDrawer';
import { UsageChip } from '../usage/UsageChip';
import { Orb } from '../voice/Orb';
import { voiceSettings } from '../voice/settings';
import { useVoice } from '../voice/useVoice';
import { VoicePanel } from '../voice/VoicePanel';
import { Composer } from './Composer';
import { MessageList } from './MessageList';
import { useChat } from './useChat';

const VIEW_KEY = 'jarvis.view';

function readView(): 'voice' | 'text' {
  try { return window.localStorage.getItem(VIEW_KEY) === 'text' ? 'text' : 'voice'; } catch { return 'voice'; }
}

/** Space anywhere except a text field or a button (which handle Space themselves). */
function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return el.isContentEditable || !!el.closest('input, textarea, select, button, [role=button], a');
}

export function ChatScreen({ api, onUnauthorized, onLogout }: { api: Api; onUnauthorized: () => void; onLogout: () => void }) {
  const voiceIn = useRef<((m: BrowserOut) => void) | null>(null);
  const onServer = useCallback((m: BrowserOut) => voiceIn.current?.(m), []);
  const { state, sendText, answerApproval, send } = useChat(api, onUnauthorized, onServer);
  const sendRef = useRef<(m: BrowserIn) => boolean>(send);
  sendRef.current = send;
  const settings = useMemo(
    () => voiceSettings({ settings: state.settings }, typeof navigator === 'undefined' ? '' : navigator.userAgent),
    [state.settings],
  );
  const voice = useVoice(useCallback((m: BrowserIn) => sendRef.current(m), []), settings);
  voiceIn.current = voice.onServer;

  const [view, setView] = useState<'voice' | 'text'>(readView);
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const waiting = state.approvals.length;
  const showVoice = voice.view.supported && view === 'voice';
  const { tap, micOff } = voice;

  const toggleView = useCallback(() => {
    setView((v) => {
      const next = v === 'voice' ? 'text' : 'voice';
      try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* per-device convenience only */ }
      if (next === 'text') micOff();
      return next;
    });
  }, [micOff]);

  useEffect(() => {
    if (!showVoice) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (e.repeat || isTypingTarget(e.target) || drawer) return;
      e.preventDefault();
      tap();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showVoice, tap, drawer]);

  const headerOrb = state.pending && voice.view.orb !== 'speaking' ? 'thinking' : voice.view.orb;

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-zinc-800 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Orb state={headerOrb} />
        <div className="min-w-0 flex-1 overflow-x-auto"><UsageChip usage={state.usage} /></div>
        {voice.view.supported && (
          <button
            type="button" onClick={toggleView} aria-pressed={view === 'text'}
            aria-label={view === 'voice' ? 'Text mode' : 'Voice mode'}
            className="h-9 shrink-0 rounded-lg border border-zinc-700 px-3 text-sm text-zinc-200"
          >
            {view === 'voice' ? '⌨︎' : 'Voice'}
          </button>
        )}
        <button
          type="button" onClick={() => setDrawer(true)}
          className="relative h-9 shrink-0 rounded-lg border border-zinc-700 px-3 text-sm text-zinc-200"
        >
          Projects
          {waiting > 0 && (
            <span aria-label={`${waiting} waiting`} className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-black">
              {waiting}
            </span>
          )}
        </button>
      </header>
      {state.conn === 'reconnecting' && (
        <p role="status" className="bg-amber-500/10 px-4 py-1 text-center text-xs text-amber-300">Reconnecting…</p>
      )}
      {showVoice && <VoicePanel view={voice.view} onTap={tap} />}
      <div className="flex-1 overflow-y-auto">
        <MessageList items={state.items} pending={state.pending} />
      </div>
      {!voice.view.supported && (
        <p className="px-4 pt-2 text-center text-xs text-zinc-500">Voice needs Chrome or Safari. Type to JARVIS here.</p>
      )}
      <Composer onSend={sendText} disabled={state.conn !== 'open'} />
      <ProjectsDrawer open={drawer} onClose={closeDrawer} sessions={state.sessions} approvals={state.approvals} onAnswer={answerApproval} onLogout={onLogout} />
    </div>
  );
}
