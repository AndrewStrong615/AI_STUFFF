import { randomUUID } from 'node:crypto';
import type { DB } from './db/db.js';
import { getSetting, setSetting } from './db/db.js';
import { Bus } from './bus.js';
import { Store } from './store.js';
import { ProjectService } from './projects/service.js';
import type { BrainPort } from './brain.js';
import { Router, type RouterServices, type SendOptions, type SendResult, type UsageStatus } from './router/router.js';
import type { IntentMatch, ProjectRef, ResolveResult } from './router/types.js';
import type { ApprovalView, SessionView } from './protocol.js';

/** Project sessions (Phase 3 supervisor implements this). */
export interface Workers {
  send(slug: string, task: string, opts: SendOptions): Promise<SendResult>;
  redirect(slug: string, task: string, opts: SendOptions): Promise<SendResult>;
  stop(slug: string): Promise<boolean>;
  /** Forward an approval verdict to the session that asked. */
  verdict(sessionId: string, requestId: string, behavior: 'allow' | 'deny'): void;
}

export type TaskCheck = { allow: true } | { allow: false; status: 'guard_blocked'; reason: string; offerOvernight?: boolean };

/** Usage Guard (Phase 6 implements this). */
export interface GuardPort {
  mode(): string;
  /** How many project sessions may work at once in the current mode. */
  maxParallel(): number;
  /** May a new project task start now? */
  checkNewTask(o: { override?: boolean }): TaskCheck;
  /** Model for a project session: Opus only when asked and in Normal mode (token saver 6). */
  workerModel(useOpus?: boolean): string;
  usage(): UsageStatus;
  /** Router-only pauses the brain. Returns a refusal sentence, or null when the brain may run. */
  brainRefusal(): string | null;
}

export interface UsageSample {
  session_id: string | null; five_hour_pct: number | null; five_hour_resets_at: number | null;
  seven_day_pct: number | null; seven_day_resets_at: number | null; context_pct: number | null;
}

/** Optional extras the Phase 6 Guard provides on top of GuardPort. */
export interface GuardRuntime extends GuardPort {
  ingest?(s: UsageSample): void;
  recompute?(): void;
  atReserve?(): boolean;
  inOvernightWindow?(): boolean;
  onModeChange?: (from: string, to: string, why: { five_hour_pct: number | null; seven_day_pct: number | null }) => void;
}

export interface CloudPort {
  start(slug: string, task: string): Promise<{ ok: boolean; session_id?: string; url?: string; error?: string }>;
}

export interface CoreDeps {
  db: DB;
  bus?: Bus;
  brain: BrainPort;
  matchIntent: (text: string) => IntentMatch | null;
  resolveProject: (query: string, projects: ProjectRef[]) => ResolveResult;
  workers?: Workers;
  guard?: GuardPort;
  cloud?: CloudPort;
  now?: () => number;
}

/** Placeholder until Phase 3: records tasks as queued and never runs anything. */
export class QueueOnlyWorkers implements Workers {
  constructor(private readonly store: Store) {}
  async send(slug: string, task: string): Promise<SendResult> {
    this.store.upsertSession({ id: `jw-${slug}`, kind: 'worker', project_slug: slug, label: slug });
    this.store.addTask({ id: randomUUID(), session_id: `jw-${slug}`, text: task, status: 'queued' });
    return { status: 'queued' };
  }
  async redirect(slug: string, task: string): Promise<SendResult> {
    return this.send(slug, task);
  }
  async stop(): Promise<boolean> {
    return false;
  }
  verdict(): void {}
}

export const PLAN_PARALLEL: Record<string, number> = { pro: 1, max5x: 2, max20x: 3 };

export class StaticGuard implements GuardPort {
  constructor(private readonly plan = 'pro') {}
  mode(): string { return 'normal'; }
  maxParallel(): number { return PLAN_PARALLEL[this.plan] ?? 1; }
  checkNewTask(): TaskCheck { return { allow: true }; }
  workerModel(useOpus?: boolean): string { return useOpus ? 'opus' : 'sonnet'; }
  usage(): UsageStatus {
    return { five_hour_pct: null, seven_day_pct: null, resets: { five_hour: null, seven_day: null }, mode: 'normal' };
  }
  brainRefusal(): string | null { return null; }
}

interface PendingBrain { channel: string; started: number }

/** Shared server logic: router + brain path + the operations the brain tools also call. */
export class Core implements RouterServices {
  readonly bus: Bus;
  readonly store: Store;
  readonly projectsSvc: ProjectService;
  readonly router: Router;
  workers: Workers;
  guard: GuardRuntime;
  cloud?: CloudPort;
  private readonly brain: BrainPort;
  private readonly pending = new Map<string, PendingBrain>();
  private readonly nowFn: () => number;
  private readonly resolveFn: (query: string, projects: ProjectRef[]) => ResolveResult;
  /** Counts brain requests; tests assert router intents leave it at 0 (R21). */
  brainCalls = 0;
  routerHandled = 0;

  constructor(d: CoreDeps) {
    this.bus = d.bus ?? new Bus();
    this.nowFn = d.now ?? Date.now;
    this.store = new Store(d.db, this.nowFn);
    this.projectsSvc = new ProjectService(d.db);
    this.brain = d.brain;
    this.workers = d.workers ?? new QueueOnlyWorkers(this.store);
    this.guard = d.guard ?? new StaticGuard();
    this.cloud = d.cloud;
    this.resolveFn = d.resolveProject;
    this.router = new Router({ matchIntent: d.matchIntent, resolveProject: d.resolveProject, services: this });
  }

  /** Entry point for typed and spoken text (Section 6 "Text chat"). */
  async handleUserText(text: string, channel: 'voice' | 'text'): Promise<void> {
    const outcome = await this.router.route(text);
    if (outcome.handled) {
      this.routerHandled++;
      this.store.addMessage({ role: 'user', channel, handled_by: 'router', content: text });
      this.say(outcome.text, channel, 'router');
      return;
    }
    this.store.addMessage({ role: 'user', channel, handled_by: 'brain', content: text });
    const refusal = this.guard.brainRefusal();
    if (refusal) {
      this.say(refusal, channel, 'router');
      return;
    }
    if (!this.brain.connected()) {
      this.say("My brain session isn't connected right now, so I can only do simple commands like what's running.", channel, 'router');
      this.onBrainMissing?.();
      return;
    }
    const context = this.recentExchanges(text);
    const msg_id = randomUUID().replace(/-/g, '');
    this.pending.set(msg_id, { channel, started: this.nowFn() });
    this.brainCalls++;
    this.bus.emit('assistant_text', { text: '', speak: false, handled_by: 'brain', pending: true });
    try {
      await this.brain.ask({ msg_id, text, context });
    } catch {
      this.pending.delete(msg_id);
      this.say("I couldn't reach my brain session. Try again in a moment.", channel, 'router');
      this.onBrainMissing?.();
    }
  }

  /** Hook for the supervisor to (re)start the brain when it's missing. */
  onBrainMissing?: () => void;
  /** Hook for Phase 3 project cloning. */
  projectAdder?: (p: { name: string; repoUrl: string; aliases?: string[] }) => Promise<import('./projects/service.js').ProjectRow>;
  /** Hook for Phase 6 cloud follow-ups. */
  cloudMessenger?: (session: string, text: string) => Promise<{ ok: boolean; error?: string }>;
  /** Hook for Phase 3 report handling; default stores an update. */
  reportHandler?: (sessionId: string, r: { kind: string; text: string; branch?: string | null; pr_url?: string | null }) => Promise<void>;

  resolve(q: string): ResolveResult {
    return this.resolveFn(q, this.projects());
  }

  async addProject(p: { name: string; repoUrl: string; aliases?: string[] }) {
    const row = this.projectAdder ? await this.projectAdder(p) : this.projectsSvc.add(p);
    this.bus.emit('state');
    return row;
  }

  async messageCloud(session: string, text: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.cloudMessenger) return { ok: false, error: 'cloud sessions are not set up yet' };
    return this.cloudMessenger(session, text);
  }

  async onReport(sessionId: string, r: { kind: string; text: string; branch?: string | null; pr_url?: string | null }): Promise<void> {
    this.store.touchSession(sessionId);
    if (this.reportHandler) return this.reportHandler(sessionId, r);
    const u = this.store.addUpdate({ session_id: sessionId, task_id: null, kind: r.kind, priority: 'normal', text: r.text });
    this.bus.emit('update', u);
  }

  /** The brain's reply tool lands here. */
  brainReply(msgId: string, text: string): boolean {
    const p = this.pending.get(msgId);
    // Replies with an unknown msg_id are still shown (e.g. after a restart) but spoken only if from voice.
    this.pending.delete(msgId);
    this.say(text, (p?.channel as 'voice' | 'text') ?? 'text', 'brain');
    return true;
  }

  say(text: string, channel: string, handledBy: 'router' | 'brain'): void {
    this.store.addMessage({ role: 'assistant', channel, handled_by: handledBy, content: text });
    this.bus.emit('assistant_text', { text, speak: channel === 'voice', handled_by: handledBy });
  }

  private recentExchanges(current: string): { role: 'user' | 'assistant'; content: string }[] {
    const rows = this.store.recentMessages(13).filter((m) => m.content !== '');
    // drop the just-stored current message
    if (rows.at(-1)?.role === 'user' && rows.at(-1)?.content === current) rows.pop();
    return rows.slice(-12).map((m) => ({ role: m.role, content: m.content }));
  }

  // ---- RouterServices ----
  now(): number { return this.nowFn(); }
  /** Projects, plus connected attached sessions (R23) addressable by their folder name. */
  projects(): ProjectRef[] {
    const ps: ProjectRef[] = this.projectsSvc.list().map(({ slug, name, aliases }) => ({ slug, name, aliases }));
    for (const s of this.store.listSessions().filter((x) => x.kind === 'attached' && x.status !== 'stopped')) {
      const folder = (s.label.split(' · ').pop() ?? s.label).split('/').filter(Boolean).pop() ?? s.label;
      ps.push({ slug: s.id, name: folder, aliases: [s.label] });
    }
    return ps;
  }
  sessions(): SessionView[] { return this.store.sessionViews(); }
  lastReport(slug: string): { text: string; created_at: string } | null {
    const r = this.store.lastReport(slug.startsWith('att-') ? slug : `jw-${slug}`);
    return r ? { text: r.text, created_at: r.created_at } : null;
  }
  lastResult(slug: string) {
    const t = this.store.lastFinishedTask(`jw-${slug}`);
    return t ? { summary: t.summary, branch: t.branch, pr_url: t.pr_url, status: t.status } : null;
  }
  pendingApprovals(): ApprovalView[] { return this.store.pendingApprovals(); }
  async answerApproval(requestId: string, decision: 'allow' | 'deny'): Promise<boolean> {
    const sessionId = this.store.answerApproval(requestId, decision);
    if (!sessionId) return false;
    this.workers.verdict(sessionId, requestId, decision);
    this.bus.emit('state');
    return true;
  }
  send(slug: string, task: string, opts: SendOptions): Promise<SendResult> { return this.workers.send(slug, task, opts); }
  redirect(slug: string, task: string, opts: SendOptions): Promise<SendResult> { return this.workers.redirect(slug, task, opts); }
  async stop(slug: string): Promise<boolean> {
    if (await this.workers.stop(slug)) return true;
    return this.cloudStopper ? this.cloudStopper(slug) : false;
  }
  /** Phase 6: cloud sessions have no Escape; stop sends a follow-up. */
  cloudStopper?: (slug: string) => Promise<boolean>;
  async startCloud(slug: string, task: string) {
    if (!this.cloud) return { ok: false, error: 'cloud sessions are not set up yet' };
    return this.cloud.start(slug, task);
  }
  usage(): UsageStatus { return this.guard.usage(); }
  setMutedUntil(untilMs: number | null): void { setSetting(this.store.db, 'muted_until', untilMs === null ? '0' : String(untilMs)); }
  mutedUntil(): number { return Number(getSetting(this.store.db, 'muted_until') ?? '0'); }
  lastSpoken(): string | null { return this.store.lastAssistantMessage()?.content ?? null; }
}
