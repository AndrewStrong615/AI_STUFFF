/** Section 8 "What gets said": spoken templates, priorities and push rules. No Claude usage. */
export type UpdateKind = 'approval' | 'question' | 'blocked' | 'done' | 'failed' | 'guard' | 'started' | 'progress';

export const PRIORITY: Record<UpdateKind, 'urgent' | 'high' | 'normal' | 'low'> = {
  approval: 'urgent', question: 'urgent', blocked: 'high', done: 'high', failed: 'high', guard: 'high', started: 'normal', progress: 'low',
};
export const SPOKEN: Record<UpdateKind, boolean> = {
  approval: true, question: true, blocked: true, done: true, failed: true, guard: true, started: true, progress: false,
};
export const PUSHED: Record<UpdateKind, boolean> = {
  approval: true, question: true, blocked: true, done: true, failed: true, guard: true, started: false, progress: false,
};

export function isKind(k: string): k is UpdateKind {
  return k in PRIORITY;
}

export function firstSentence(text: string): string {
  const t = text.trim();
  const m = /^(.+?[.!?])(\s|$)/s.exec(t);
  return (m?.[1] ?? t).trim();
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
function ensurePeriod(s: string): string {
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** The sentence JARVIS says for an update. `text` is the report text, or the approval description. */
export function spokenText(kind: string, project: string, text: string, opts: { prOpened?: boolean } = {}): string {
  switch (kind) {
    case 'approval': return `${project} wants to ${lowerFirst(text.replace(/[.!?]+$/, ''))}. Allow?`;
    case 'question': return `${project} has a question: ${text}`;
    case 'blocked': return `${project} is stuck: ${text}`;
    case 'done': return `${project} finished. ${ensurePeriod(firstSentence(text))}${opts.prOpened ? ' PR opened.' : ''}`;
    case 'failed': return `${project} stopped unexpectedly.`;
    case 'guard': return text;
    case 'started': return `${project} is on it.`;
    default: return text;
  }
}

/** ntfy body: never code, file contents or tokens. Approvals only say to open JARVIS. */
export function pushText(kind: string, project: string, spoken: string): string {
  if (kind === 'approval') return `${project} needs an approval. Open JARVIS.`;
  return spoken.length > 300 ? `${spoken.slice(0, 297)}...` : spoken;
}
