import { useEffect } from 'react';
import type { ApprovalView, SessionView } from '../protocol';

const STATUS_DOT: Record<string, string> = {
  busy: 'bg-sky-500', idle: 'bg-emerald-500', starting: 'bg-sky-300', waiting_approval: 'bg-amber-500',
  failed: 'bg-red-500', stopped: 'bg-zinc-600', unknown: 'bg-zinc-500',
};

export function statusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

export function ApprovalCard({ a, onAnswer }: { a: ApprovalView; onAnswer: (id: string, d: 'allow' | 'deny') => void }) {
  return (
    <li className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3" data-testid="approval">
      <p className="text-xs uppercase tracking-wider text-amber-300">{a.project ?? a.session_id}</p>
      <p className="mt-1 text-sm text-zinc-100">{a.description}</p>
      {a.input_preview && (
        <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-zinc-950 p-2 text-xs text-zinc-400">{a.input_preview}</pre>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => onAnswer(a.request_id, 'allow')}
          className="h-10 flex-1 rounded-lg bg-emerald-600 text-sm font-medium text-white">Allow</button>
        <button type="button" onClick={() => onAnswer(a.request_id, 'deny')}
          className="h-10 flex-1 rounded-lg bg-zinc-700 text-sm font-medium text-white">Deny</button>
      </div>
    </li>
  );
}

function SessionRow({ s }: { s: SessionView }) {
  return (
    <li className="rounded-xl border border-zinc-800 bg-zinc-900 p-3" data-testid="session">
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[s.status] ?? 'bg-zinc-500'}`} />
        <span className="flex-1 truncate text-sm font-medium text-zinc-100">
          {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-zinc-600">{s.label}</a> : s.label}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-zinc-500">{s.kind}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        {statusLabel(s.status)}
        {typeof s.context_pct === 'number' && ` · ctx ${Math.round(s.context_pct)}%`}
      </p>
      {s.last_report && <p className="mt-1 line-clamp-3 text-xs text-zinc-300">{s.last_report}</p>}
    </li>
  );
}

export function ProjectsDrawer(props: {
  open: boolean; onClose: () => void; sessions: SessionView[]; approvals: ApprovalView[];
  onAnswer: (id: string, d: 'allow' | 'deny') => void; onLogout?: () => void;
}) {
  const { open, onClose, sessions, approvals, onAnswer, onLogout } = props;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <div className={`fixed inset-0 z-20 ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div onClick={onClose} className={`absolute inset-0 bg-black/60 transition-opacity ${open ? 'opacity-100' : 'opacity-0'}`} />
      <aside
        role="dialog" aria-modal="true" aria-label="Projects"
        className={`absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-zinc-800 bg-zinc-950 transition-transform ${open ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <header className="flex items-center justify-between border-b border-zinc-800 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <h2 className="text-base font-semibold text-zinc-100">Projects</h2>
          <button type="button" onClick={onClose} className="h-9 rounded-lg px-3 text-sm text-zinc-400 hover:text-zinc-100">Close</button>
        </header>
        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
          {approvals.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-amber-300">Waiting for you</h3>
              <ul className="space-y-2">{approvals.map((a) => <ApprovalCard key={a.request_id} a={a} onAnswer={onAnswer} />)}</ul>
            </section>
          )}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Sessions</h3>
            {sessions.length === 0
              ? <p className="text-sm text-zinc-500">No sessions yet.</p>
              : <ul className="space-y-2">{sessions.map((s) => <SessionRow key={s.id} s={s} />)}</ul>}
          </section>
        </div>
        {onLogout && (
          <footer className="border-t border-zinc-800 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button type="button" onClick={onLogout} className="h-10 w-full rounded-lg text-sm text-zinc-400 hover:text-zinc-100">Log out</button>
          </footer>
        )}
      </aside>
    </div>
  );
}
