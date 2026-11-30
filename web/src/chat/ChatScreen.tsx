import { useCallback, useState } from 'react';
import type { Api } from '../api';
import { ProjectsDrawer } from '../projects/ProjectsDrawer';
import { UsageChip } from '../usage/UsageChip';
import { Orb } from '../voice/Orb';
import { Composer } from './Composer';
import { MessageList } from './MessageList';
import { useChat } from './useChat';

export function ChatScreen({ api, onUnauthorized, onLogout }: { api: Api; onUnauthorized: () => void; onLogout: () => void }) {
  const { state, sendText, answerApproval } = useChat(api, onUnauthorized);
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const waiting = state.approvals.length;

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-2 border-b border-zinc-800 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Orb state={state.pending ? 'thinking' : 'idle'} />
        <div className="min-w-0 flex-1 overflow-x-auto"><UsageChip usage={state.usage} /></div>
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
      <div className="flex-1 overflow-y-auto">
        <MessageList items={state.items} pending={state.pending} />
      </div>
      <Composer onSend={sendText} disabled={state.conn !== 'open'} />
      <ProjectsDrawer open={drawer} onClose={closeDrawer} sessions={state.sessions} approvals={state.approvals} onAnswer={answerApproval} onLogout={onLogout} />
    </div>
  );
}
