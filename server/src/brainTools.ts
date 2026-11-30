import { z } from 'zod';
import type { Hub, ToolContext } from './hub.js';
import type { Core } from './core.js';

const BRAIN_ONLY = new Set(['reply', 'list_sessions', 'project_status', 'send_to_project', 'stop_project', 'answer_approval',
  'add_project', 'start_cloud_task', 'message_cloud_session', 'usage_status']);

export const REPORT_KINDS = ['started', 'progress', 'done', 'blocked', 'question'] as const;
export const ReportArgs = z.object({
  kind: z.enum(REPORT_KINDS), text: z.string().max(4000), branch: z.string().optional().nullable(), pr_url: z.string().optional().nullable(),
});
export type ReportArgs = z.infer<typeof ReportArgs>;

/**
 * Registers the Section 6 brain tools and the worker `report` tool on the hub.
 * They run the same Core code as the router, so the Usage Guard applies either way.
 */
export function registerTools(hub: Hub, core: Core): void {
  const brain = <S extends z.ZodTypeAny>(name: string, schema: S, fn: (a: z.infer<S>, ctx: ToolContext) => unknown) => {
    hub.registerTool(name, async (raw, ctx) => {
      if (BRAIN_ONLY.has(name) && ctx.role !== 'brain') return { ok: false, error: `${name} is only for the brain` };
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return { ok: false, error: `bad arguments: ${parsed.error.issues.map((i) => i.message).join('; ')}` };
      return fn(parsed.data, ctx);
    });
  };

  const resolve = (q: string) => core.resolve(q);

  brain('reply', z.object({ msg_id: z.string(), text: z.string().min(1).max(4000) }), (a) => ({ ok: core.brainReply(a.msg_id, a.text) }));

  brain('list_sessions', z.object({}).passthrough(), () => ({
    projects: core.projectsSvc.list().map((p) => {
      const s = core.store.getSession(`jw-${p.slug}`);
      return { name: p.name, slug: p.slug, aliases: p.aliases, status: s?.status ?? 'stopped', last_report: core.lastReport(p.slug)?.text ?? null };
    }),
    sessions: core.sessions().filter((s) => s.kind !== 'brain'),
  }));

  brain('project_status', z.object({ project: z.string() }), (a) => {
    const r = resolve(a.project);
    if (r.status !== 'found') return r.status === 'ambiguous' ? { status: 'ambiguous', candidates: r.candidates.map((c) => c.name) } : { status: 'not_found' };
    const sid = `jw-${r.project.slug}`;
    const task = core.store.tasksFor(sid, ['queued', 'sent', 'running', 'blocked']).at(-1) ?? core.store.lastFinishedTask(sid);
    return {
      project: r.project.name,
      status: core.store.getSession(sid)?.status ?? 'stopped',
      reports: core.store.reports(sid, 5).map((u) => ({ kind: u.kind, text: u.text, at: u.created_at })),
      pending_approval: core.pendingApprovals().find((p) => p.session_id === sid) ?? null,
      branch: task?.branch ?? null,
      pr_url: task?.pr_url ?? null,
    };
  });

  brain('send_to_project', z.object({ project: z.string(), task: z.string().min(1).max(4000), override: z.boolean().optional() }), async (a) => {
    const r = resolve(a.project);
    if (r.status === 'not_found') return { status: 'not_found' };
    if (r.status === 'ambiguous') return { status: 'ambiguous', reason: `Which one: ${r.candidates.map((c) => c.name).join(', ')}?` };
    return core.send(r.project.slug, a.task, { override: a.override });
  });

  brain('stop_project', z.object({ project: z.string() }), async (a) => {
    const r = resolve(a.project);
    if (r.status !== 'found') return { ok: false, error: r.status };
    return { ok: await core.stop(r.project.slug) };
  });

  brain('answer_approval', z.object({ approval_id: z.string(), decision: z.enum(['allow', 'deny']) }), async (a) => ({
    ok: await core.answerApproval(a.approval_id, a.decision),
  }));

  brain('add_project', z.object({ name: z.string().min(1).max(80), repo_url: z.string().min(1), aliases: z.array(z.string()).optional() }), async (a) => {
    try {
      return { ok: true, project: await core.addProject({ name: a.name, repoUrl: a.repo_url, aliases: a.aliases }) };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });

  brain('start_cloud_task', z.object({ project: z.string(), task: z.string().min(1) }), async (a) => {
    const r = resolve(a.project);
    if (r.status !== 'found') return { ok: false, error: r.status };
    return core.startCloud(r.project.slug, a.task);
  });

  brain('message_cloud_session', z.object({ session: z.string(), text: z.string().min(1) }), async (a) => core.messageCloud(a.session, a.text));

  brain('usage_status', z.object({}).passthrough(), () => {
    const u = core.usage();
    return { five_hour_pct: u.five_hour_pct, seven_day_pct: u.seven_day_pct, resets: u.resets, mode: u.mode };
  });

  hub.registerTool('report', async (raw, ctx) => {
    if (ctx.role === 'brain') return { ok: false, error: 'report is for project sessions' };
    const parsed = ReportArgs.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'bad arguments' };
    await core.onReport(ctx.sessionId, parsed.data);
    return { ok: true };
  });
}
