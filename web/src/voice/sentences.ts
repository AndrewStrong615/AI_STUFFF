/**
 * Split a reply into sentences so each becomes its own utterance (stopping is instant).
 * Splits on . ! ? followed by whitespace, and on line breaks, so "Retina.ai" and "3.5" stay whole.
 */
export function splitSentences(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?…]["')\]]*)\s+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/**
 * Join two or more queued updates into one sentence (SPEC Section 8):
 * ["Retina finished.", "SAT Dive is stuck."] -> "Retina finished, and SAT Dive is stuck."
 */
export function mergeUpdates(texts: string[]): string {
  const parts = texts.map((t) => t.trim()).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? '';
  const bare = parts.map((p) => p.replace(/[.!\s]+$/, ''));
  const last = bare.pop() as string;
  const end = /[?]$/.test(last) ? '' : '.';
  return `${bare.join(', ')}, and ${last}${end}`;
}
