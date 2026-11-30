import type { IntentMatch, ProjectRef, ResolveResult } from './types.js';
import type { ApprovalView, SessionView } from '../protocol.js';

export type SendStatus = 'sent' | 'queued' | 'ambiguous' | 'not_found' | 'guard_blocked';
export interface SendResult { status: SendStatus; reason?: string; candidates?: string[] }
export interface SendOptions { override?: boolean; overnight?: boolean; useOpus?: boolean }
export interface UsageStatus {
  five_hour_pct: number | null; seven_day_pct: number | null;
  resets: { five_hour: number | null; seven_day: number | null }; mode: string;
}

/** Everything the router (and the brain tools) can do. One implementation: server/src/core.ts. */
export interface RouterServices {
  projects(): ProjectRef[];
  sessions(): SessionView[];
  lastReport(slug: string): { text: string; created_at: string } | null;
  lastResult(slug: string): { summary: string | null; branch: string | null; pr_url: string | null; status: string } | null;
  pendingApprovals(): ApprovalView[];
  answerApproval(requestId: string, decision: 'allow' | 'deny'): Promise<boolean>;
  send(slug: string, task: string, opts: SendOptions): Promise<SendResult>;
  redirect(slug: string, task: string, opts: SendOptions): Promise<SendResult>;
  stop(slug: string): Promise<boolean>;
  startCloud(slug: string, task: string): Promise<{ ok: boolean; session_id?: string; url?: string; error?: string }>;
  usage(): UsageStatus;
  setMutedUntil(untilMs: number | null): void;
  lastSpoken(): string | null;
  now(): number;
}

export interface RouterDeps {
  matchIntent: (text: string) => IntentMatch | null;
  resolveProject: (query: string, projects: ProjectRef[]) => ResolveResult;
  services: RouterServices;
}

export type RouteOutcome =
  | { handled: true; intent: IntentMatch['intent']; text: string }
  | { handled: false };

const MODE_LABEL: Record<string, string> = { normal: 'Normal', saver: 'Saver', essentials: 'Essentials', router_only: 'Router-only' };

export function modeLabel(mode: string): string {
  return MODE_LABEL[mode] ?? mode;
}

export function ago(iso: string, nowMs: number): string {
  const t = Date.parse(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

function resetPhrase(epochS: number | null, nowMs: number): string {
  if (epochS === null) return '';
  const mins = Math.max(0, Math.round((epochS * 1000 - nowMs) / 60000));
  if (mins < 60) return `, resets in ${mins} minute${mins === 1 ? '' : 's'}`;
  const h = Math.round(mins / 60);
  if (h < 48) return `, resets in ${h} hour${h === 1 ? '' : 's'}`;
  return `, resets in ${Math.round(h / 24)} days`;
}

export function joinList(items: string[], conj = 'and'): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} ${conj} ${items.at(-1)}`;
}

const STATUS_WORD: Record<string, string> = {
  stopped: 'stopped', starting: 'starting', idle: 'idle', busy: 'working', waiting_approval: 'waiting for approval',
  failed: 'failed', unknown: 'status unknown',
};

/**
 * Section 6 router. First matching intent wins. A matched intent whose project
 * can't be found passes the whole message to the brain ({handled:false}).
 * Intents 1–12 never call the brain.
 */
export class Router {
  constructor(private readonly d: RouterDeps) {}

  async route(text: string): Promise<RouteOutcome> {
    const m = this.d.matchIntent(text);
    if (!m) return { handled: false };
    const s = this.d.services;

    let project: ProjectRef | undefined;
    const needsProject = ['status', 'send', 'redirect', 'stop', 'result', 'cloud'].includes(m.intent);
    if (needsProject) {
      if (!m.project) return { handled: false };
      const r = this.d.resolveProject(m.project, s.projects());
      if (r.status === 'not_found') return { handled: false };
      if (r.status === 'ambiguous') {
        if (r.candidates.length === 1) return { handled: true, intent: m.intent, text: `Did you mean ${r.candidates[0]!.name}?` };
        return { handled: true, intent: m.intent, text: `Which one: ${joinList(r.candidates.map((c) => c.name), 'or')}?` };
      }
      project = r.project;
    }
    const out = (t: string): RouteOutcome => ({ handled: true, intent: m.intent, text: t });

    switch (m.intent) {
      case 'list': {
        const sessions = s.sessions().filter((x) => x.kind !== 'brain');
        const projects = s.projects();
        if (projects.length === 0 && sessions.length === 0) return out("You don't have any projects yet.");
        const parts: string[] = [];
        for (const p of projects) {
          const ses = sessions.find((x) => x.kind === 'worker' && x.project_slug === p.slug);
          parts.push(`${p.name} is ${STATUS_WORD[ses?.status ?? 'stopped'] ?? ses?.status}`);
        }
        for (const x of sessions.filter((x) => x.kind === 'attached')) parts.push(`attached ${x.label} is ${STATUS_WORD[x.status] ?? x.status}`);
        for (const x of sessions.filter((x) => x.kind === 'cloud')) parts.push(`cloud task ${x.label} is ${STATUS_WORD[x.status] ?? x.status}`);
        const n = projects.length;
        return out(`You have ${n} project${n === 1 ? '' : 's'}. ${capitalize(joinList(parts))}.`);
      }
      case 'status': {
        const r = s.lastReport(project!.slug);
        if (!r) return out(`${project!.name} hasn't reported anything yet.`);
        return out(`${project!.name}, ${ago(r.created_at, s.now())}: ${r.text}`);
      }
      case 'send':
      case 'redirect': {
        const task = (m.task ?? '').trim();
        if (!task) return { handled: false };
        const opts = { override: m.override, overnight: m.overnight, useOpus: m.useOpus };
        const r = m.intent === 'send' ? await s.send(project!.slug, task, opts) : await s.redirect(project!.slug, task, opts);
        return out(sendReply(project!.name, r, m.intent === 'redirect', !!m.overnight));
      }
      case 'stop': {
        const ok = await s.stop(project!.slug);
        return out(ok ? `Stopping ${project!.name}.` : `${project!.name} isn't running.`);
      }
      case 'approve':
      case 'deny': {
        const pending = s.pendingApprovals();
        const decision = m.intent === 'approve' ? 'allow' : 'deny';
        if (pending.length === 0) return out("There's nothing waiting for approval.");
        let target: ApprovalView | undefined;
        if (m.choice !== undefined) target = pending[m.choice - 1];
        else if (pending.length === 1) target = pending[0];
        if (!target) {
          const nums = pending.map((_, i) => String(i + 1));
          const which = pending.map((p, i) => `${i + 1}, ${p.project ?? 'a session'} wants to ${lowerFirst(p.description)}`);
          return out(`Which one: ${joinList(nums, 'or')}? ${which.join('. ')}.`);
        }
        const ok = await s.answerApproval(target.request_id, decision);
        if (!ok) return out('That approval was already answered.');
        return out(decision === 'allow' ? `Allowed. ${target.project ?? 'The session'} can go ahead.` : `Denied. I told ${target.project ?? 'the session'} no.`);
      }
      case 'result': {
        const r = s.lastResult(project!.slug);
        if (!r) return out(`${project!.name} hasn't finished a task yet.`);
        const summary = r.summary ?? `The last task ended as ${r.status}.`;
        const pr = r.pr_url ? ` The PR is ${r.pr_url}.` : r.branch ? ` The branch is ${r.branch}.` : '';
        return out(`${project!.name}: ${summary}${pr}`);
      }
      case 'usage': {
        const u = s.usage();
        if (u.five_hour_pct === null && u.seven_day_pct === null) {
          return out(`I don't have a usage reading yet, so I'm treating it as unknown. I'm in ${modeLabel(u.mode)} mode.`);
        }
        const fh = u.five_hour_pct === null ? 'unknown' : `${Math.round(u.five_hour_pct)}%`;
        const wk = u.seven_day_pct === null ? 'unknown' : `${Math.round(u.seven_day_pct)}%`;
        return out(`Five-hour usage is ${fh}${resetPhrase(u.resets.five_hour, s.now())}. ` +
          `Weekly is ${wk}${resetPhrase(u.resets.seven_day, s.now())}. I'm in ${modeLabel(u.mode)} mode.`);
      }
      case 'mute': {
        const minutes = m.minutes ?? 60;
        if (minutes <= 0) {
          s.setMutedUntil(null);
          return out('Updates are back on.');
        }
        s.setMutedUntil(s.now() + minutes * 60_000);
        return out(`Muted updates for ${minutes} minutes. Approvals and questions still come through.`);
      }
      case 'cloud': {
        const task = (m.task ?? '').trim();
        if (!task) return { handled: false };
        const r = await s.startCloud(project!.slug, task);
        return out(r.ok ? `Started a cloud task on ${project!.name}. You'll see it in the Claude app.` : `The cloud task didn't start: ${r.error ?? 'unknown error'}.`);
      }
      case 'repeat': {
        const last = s.lastSpoken();
        return out(last ?? "I haven't said anything yet.");
      }
    }
  }
}

export function sendReply(name: string, r: SendResult, redirect: boolean, overnight: boolean): string {
  switch (r.status) {
    case 'sent': return redirect ? `Stopped ${name} and sent the new task.` : `Sent to ${name}.`;
    case 'queued': return overnight ? `Queued for ${name} tonight.` : `Queued for ${name}. It starts when the current task is done.`;
    case 'guard_blocked': return r.reason ?? `I can't start ${name} right now because of the usage limits.`;
    case 'ambiguous': return `Which one: ${joinList(r.candidates ?? [], 'or')}?`;
    case 'not_found': return `I couldn't find ${name}.`;
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
