import { z } from 'zod';

/** Section 9 WebSocket protocol. /ws = browser <-> server (cookie auth). */
export const BrowserIn = z.discriminatedUnion('type', [
  z.object({ type: z.literal('user_text'), text: z.string().min(1).max(4000), channel: z.enum(['voice', 'text']) }),
  z.object({ type: z.literal('approve'), request_id: z.string(), decision: z.enum(['allow', 'deny']) }),
  z.object({ type: z.literal('stop_speaking') }),
]);
export type BrowserIn = z.infer<typeof BrowserIn>;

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

export type BrowserOut =
  | { type: 'assistant_text'; text: string; speak: boolean; handled_by: 'router' | 'brain'; pending?: boolean }
  | ({ type: 'update' } & UpdateView)
  | { type: 'usage'; five_hour_pct: number | null; seven_day_pct: number | null; mode: string }
  | { type: 'state'; sessions: SessionView[]; approvals: ApprovalView[] };

/** /hub = jarvis-channel <-> server (token auth). */
export const HubIn = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), role: z.enum(['brain', 'worker', 'attached']), session: z.string().min(1),
    device: z.string().optional(), cwd: z.string().optional() }),
  z.object({ type: z.literal('tool_call'), name: z.string(), args: z.record(z.string(), z.unknown()), call_id: z.string() }),
  z.object({ type: z.literal('permission_request'), request_id: z.string(), tool_name: z.string(),
    description: z.string(), input_preview: z.string().optional() }),
]);
export type HubIn = z.infer<typeof HubIn>;

export type HubOut =
  | { type: 'message'; id: string; kind: string; text: string }
  | { type: 'tool_result'; call_id: string; result: unknown }
  | { type: 'verdict'; request_id: string; behavior: 'allow' | 'deny' };
