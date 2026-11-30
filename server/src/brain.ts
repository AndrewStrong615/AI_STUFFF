/** How the server hands unmatched text to the brain session (Section 6). */
export interface BrainRequest {
  msg_id: string;
  text: string;
  /** Last 6 exchanges, oldest first. */
  context: { role: 'user' | 'assistant'; content: string }[];
}

export interface BrainPort {
  /** Delivers one request. The answer arrives later through Core.brainReply(msg_id, text). */
  ask(req: BrainRequest): Promise<void>;
  connected(): boolean;
}

/** Formats a request as the text pushed into the brain's <channel> event. */
export function formatBrainMessage(req: BrainRequest): string {
  if (req.context.length === 0) return req.text;
  const ctx = req.context.map((c) => `${c.role === 'user' ? 'User' : 'JARVIS'}: ${c.content}`).join('\n');
  return `Recent conversation:\n${ctx}\n\nUser now says: ${req.text}`;
}
