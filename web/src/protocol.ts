/**
 * Mirror of server/src/protocol.ts (SPEC Section 9). Types only: the web bundle
 * does not ship zod. Keep this file in step with the server contract.
 */

/** /ws messages the browser sends. */
export type BrowserIn =
  | { type: 'user_text'; text: string; channel: 'voice' | 'text' }
  | { type: 'approve'; request_id: string; decision: 'allow' | 'deny' }
  | { type: 'stop_speaking' };

export interface SessionView {
  id: string; kind: 'brain' | 'worker' | 'attached' | 'cloud'; project_slug: string | null;
  label: string; url: string | null; status: string; context_pct: number | null; last_seen_at: string | null;
  last_report?: string | null;
}
export interface ApprovalView {
  request_id: string; session_id: string; project: string | null; tool_name: string;
  description: string; input_preview: string | null; created_at: string;
}
export interface UpdateView {
  id: number; session_id: string | null; task_id: string | null; kind: string; priority: string;
  text: string; created_at: string; speak: boolean;
  /** The spoken sentence for this update (Section 8 templates). */
  say?: string;
}

/** /ws messages the server sends. */
export type BrowserOut =
  | { type: 'assistant_text'; text: string; speak: boolean; handled_by: 'router' | 'brain'; pending?: boolean }
  | ({ type: 'update' } & UpdateView)
  | { type: 'usage'; five_hour_pct: number | null; seven_day_pct: number | null; mode: string }
  | { type: 'state'; sessions: SessionView[]; approvals: ApprovalView[] };

/** Row shape of GET /api/messages?limit=50. */
export interface MessageRow {
  id: number; role: string; channel: string; handled_by: string; content: string; created_at: string;
}

export type UsageMsg = Extract<BrowserOut, { type: 'usage' }>;
