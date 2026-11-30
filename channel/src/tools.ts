import { z } from 'zod';
import type { Role } from './protocol.js';

/** report() for worker and attached sessions (Section 7.1). */
const report = z.object({
  kind: z.enum(['started', 'progress', 'done', 'blocked', 'question']),
  text: z.string().min(1),
  branch: z.string().optional(),
  pr_url: z.string().optional(),
});

const none = z.object({});
const project = z.string().min(1).describe('Project name or alias, as the user said it');

/** The 10 brain tools of Section 6, with exactly those argument names. */
const BRAIN_TOOLS = {
  reply: { description: 'Answer the user. msg_id is the msg_id attribute of the <channel> tag you are answering.',
    schema: z.object({ msg_id: z.string().min(1), text: z.string().min(1) }) },
  list_sessions: { description: 'List projects, attached sessions and cloud sessions, with status.', schema: none },
  project_status: { description: "A project's last 5 reports, its pending approval if any, branch and PR.",
    schema: z.object({ project }) },
  send_to_project: { description: 'Send a clear, specific task (at most 5 sentences) to a project session. override bypasses Essentials mode once.',
    schema: z.object({ project, task: z.string().min(1), override: z.boolean().optional() }) },
  stop_project: { description: "Stop a project's session.", schema: z.object({ project }) },
  answer_approval: { description: 'Allow or deny a pending approval.',
    schema: z.object({ approval_id: z.string().min(1), decision: z.enum(['allow', 'deny']) }) },
  add_project: { description: 'Add a project from its GitHub repo URL.',
    schema: z.object({ name: z.string().min(1), repo_url: z.string().min(1), aliases: z.array(z.string()).optional() }) },
  start_cloud_task: { description: 'Start a cloud session at claude.ai/code on a project.',
    schema: z.object({ project, task: z.string().min(1) }) },
  message_cloud_session: { description: 'Send a follow-up message to a cloud session.',
    schema: z.object({ session: z.string().min(1), text: z.string().min(1) }) },
  usage_status: { description: 'Plan usage: 5-hour and weekly percentages, reset times and the Guard mode.', schema: none },
} satisfies Record<string, ToolDef>;

const WORKER_TOOLS = {
  report: { description: 'Report to JARVIS: started, progress, done, blocked or question. Keep text to one line except the done summary.',
    schema: report },
} satisfies Record<string, ToolDef>;

export interface ToolDef { description: string; schema: z.ZodObject }

export const TOOLS_BY_ROLE: Record<Role, Record<string, ToolDef>> = {
  brain: BRAIN_TOOLS, worker: WORKER_TOOLS, attached: WORKER_TOOLS,
};

export interface ListedTool { name: string; description: string; inputSchema: { type: 'object'; [k: string]: unknown } }

/** Tool list for MCP tools/list, with JSON Schema generated from the Zod schemas. */
export function listTools(role: Role): ListedTool[] {
  return Object.entries(TOOLS_BY_ROLE[role]).map(([name, def]) => {
    const { $schema: _s, ...json } = z.toJSONSchema(def.schema) as Record<string, unknown>;
    return { name, description: def.description, inputSchema: { ...json, type: 'object' } };
  });
}
