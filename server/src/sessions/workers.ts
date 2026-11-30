import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionAdapter } from '../adapters/types.js';
import type { Core, Workers } from '../core.js';
import type { Hub } from '../hub.js';
import type { SendOptions, SendResult } from '../router/router.js';
import type { TaskRow } from '../store.js';
import { getSetting, setSetting } from '../db/db.js';
import type { ProjectRow } from '../projects/service.js';
import { slugify } from '../projects/service.js';
import { classifyScreen } from './screens.js';
import type { Supervisor } from './supervisor.js';
import { PRIORITY, SPOKEN, isKind, spokenText } from '../notify/templates.js';
import { addBusyMinutes } from '../guard/report.js';

/** Section 7.2: written to every project as .claude/settings.local.json. */
export const WORKER_SETTINGS = {
  permissions: {
    defaultMode: 'acceptEdits',
    allow: ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git add:*)', 'Bash(git commit:*)',
      'Bash(git checkout -b jarvis/:*)', 'Bash(git push -u origin jarvis/:*)', 'Bash(npm test:*)', 'Bash(npm run:*)', 'Bash(pytest:*)'],
    deny: ['Bash(git push --force:*)', 'Bash(git push origin main:*)', 'Bash(git push origin master:*)', 'Bash(rm -rf:*)',
      'Read(./.env*)', 'Read(./node_modules/**)', 'Read(./dist/**)', 'Read(./data/**)'],
  },
};

export interface GitRunner {
  clone(repoUrl: string, dir: string): Promise<void>;
}

export interface PrOpener {
  open(p: { repoUrl: string; branch: string; title: string; body: string }): Promise<{ url: string } | null>;
}

export interface WorkerOptions {
  sessions: SessionAdapter;
  hub: Hub;
  core: Core;
  supervisor: Supervisor;
  projectsDir: string;
  git: GitRunner;
  prs?: PrOpener;
  taskMaxMinutes: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for the channel after the screen is ready. */
  channelTimeoutMs?: number;
  reportTimeoutMs?: number;   // 60 s
  idleExitMs?: number;        // 2 h
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

const ACTIVE = ['sent', 'running', 'blocked'];

interface Live {
  retries: number;
  /** ms when the current task was (re)sent and no report has arrived since. */
  awaitingSince?: number;
  wrapUpSent?: boolean;
  lastActive: number;
}

/** Project sessions on the box: start, resume, stop, queue, reports and the lifecycle table. */
export class WorkerSupervisor implements Workers {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly live = new Map<string, Live>();
  private readonly starting = new Map<string, Promise<boolean>>();
  private tickTimer?: NodeJS.Timeout;

  constructor(readonly o: WorkerOptions) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    o.core.reportHandler = (sid, r) => this.onReport(sid, r);
    o.core.projectAdder = (p) => this.addProject(p);
    o.hub.on('disconnected', (c) => {
      if (c.role === 'worker') void this.checkDead(c.sessionId);
      if (c.role === 'attached' && this.busy(c.sessionId)) void this.markDead(c.sessionId);
    });
  }

  private get core(): Core { return this.o.core; }
  private sid(slug: string): string { return slug.startsWith('att-') ? slug : `jw-${slug}`; }
  private dir(slug: string): string { return join(this.o.projectsDir, slug); }
  private liveOf(sid: string): Live {
    let l = this.live.get(sid);
    if (!l) { l = { retries: 0, lastActive: this.now() }; this.live.set(sid, l); }
    return l;
  }
  projectName(sid: string): string {
    const s = this.core.store.getSession(sid);
    const p = s?.project_slug ? this.core.projectsSvc.get(s.project_slug) : undefined;
    return p?.name ?? s?.label ?? sid;
  }

  // ---------- projects (R14) ----------

  async addProject(p: { name: string; repoUrl: string; aliases?: string[] }): Promise<ProjectRow> {
    const slug = slugify(p.name);
    const dir = this.dir(slug);
    if (!existsSync(join(dir, '.git'))) {
      mkdirSync(this.o.projectsDir, { recursive: true });
      await this.o.git.clone(p.repoUrl, dir);
    }
    writeWorkerSettings(dir);
    const row = this.core.projectsSvc.add(p);
    this.core.store.upsertSession({ id: this.sid(row.slug), kind: 'worker', project_slug: row.slug, label: row.name, status: 'stopped' });
    return row;
  }

  // ---------- tasks (R7, R11) ----------

  async send(slug: string, task: string, opts: SendOptions): Promise<SendResult> {
    if (slug.startsWith('att-')) return this.sendAttached(slug, task, opts);
    const project = this.core.projectsSvc.get(slug);
    if (!project) return { status: 'not_found' };
    const sid = this.sid(slug);
    this.core.store.upsertSession({ id: sid, kind: 'worker', project_slug: slug, label: project.name, status: this.core.store.getSession(sid)?.status ?? 'stopped' });
    if (opts.overnight) {
      this.core.store.addTask({ id: randomUUID(), session_id: sid, text: task, status: 'queued', overnight: true });
      this.core.bus.emit('state');
      return { status: 'queued' };
    }
    const check = this.core.guard.checkNewTask({ override: opts.override });
    if (!check.allow) {
      this.core.store.addTask({ id: randomUUID(), session_id: sid, text: task, status: 'guard_blocked' });
      return { status: 'guard_blocked', reason: check.reason };
    }
    const t = this.core.store.addTask({ id: randomUUID(), session_id: sid, text: task, status: 'queued' });
    if (opts.useOpus) setSetting(this.core.store.db, `model.${t.id}`, this.core.guard.workerModel(true));
    if (this.busy(sid) || this.runningCount() >= this.core.guard.maxParallel()) {
      this.core.bus.emit('state');
      return { status: 'queued' };
    }
    const ok = await this.dispatch(t);
    return ok ? { status: 'sent' } : { status: 'queued', reason: 'the session did not start' };
  }

  /** Attached sessions (R23): JARVIS can send and hear, but can't start or stop the laptop's process. */
  private async sendAttached(sid: string, task: string, opts: SendOptions): Promise<SendResult> {
    if (!this.o.hub.isConnected(sid)) return { status: 'not_found' };
    const check = this.core.guard.checkNewTask({ override: opts.override });
    if (!check.allow) return { status: 'guard_blocked', reason: check.reason };
    const t = this.core.store.addTask({ id: randomUUID(), session_id: sid, text: task, status: 'queued' });
    if (this.busy(sid)) return { status: 'queued' };
    this.core.store.updateTask(t.id, { status: 'sent', started_at: isoNow(this.now()) });
    this.core.store.setSessionStatus(sid, 'busy');
    const l = this.liveOf(sid);
    l.retries = 0; l.awaitingSince = this.now(); l.lastActive = this.now();
    this.o.hub.sendMessage(sid, { id: t.id, kind: 'task', text: task });
    this.core.bus.emit('state');
    return { status: 'sent' };
  }

  async redirect(slug: string, task: string, opts: SendOptions): Promise<SendResult> {
    const sid = this.sid(slug);
    if (this.busy(sid) && !sid.startsWith('att-')) {
      await this.interrupt(sid, 'stopped');
      await this.waitIdle(sid, 5000);
    }
    return this.send(slug, task, opts);
  }

  async stop(slug: string): Promise<boolean> {
    const sid = this.sid(slug);
    if (sid.startsWith('att-')) return false;
    if (!(await this.o.sessions.isRunning(sid)) || !this.busy(sid)) return false;
    await this.interrupt(sid, 'stopped');
    void this.dispatchNext();
    return true;
  }

  verdict(sessionId: string, requestId: string, behavior: 'allow' | 'deny'): void {
    if (requestId.startsWith('keep-')) {
      // JARVIS's own "keep going?" question after TASK_MAX_MINUTES.
      if (behavior === 'allow') {
        this.o.hub.sendMessage(sessionId, { id: randomUUID(), kind: 'task', text: 'The user says keep going. Continue the current task.' });
        const l = this.liveOf(sessionId);
        l.wrapUpSent = false;
        const t = this.current(sessionId);
        if (t) this.core.store.updateTask(t.id, { started_at: isoNow(this.now()) });
      }
      return;
    }
    this.o.hub.verdict(sessionId, requestId, behavior);
    const t = this.current(sessionId);
    this.core.store.setSessionStatus(sessionId, t ? 'busy' : 'idle');
  }

  /** Escape interrupts the current turn (Section 7.2 "Stopping"). */
  private async interrupt(sid: string, status: 'stopped' | 'failed'): Promise<void> {
    await this.o.sessions.keys(sid, ['Escape']);
    const t = this.current(sid);
    if (t) { this.core.store.updateTask(t.id, { status, finished_at: isoNow(this.now()) }); this.recordBusy(t); }
    this.core.store.expireApprovals(sid);
    this.core.store.setSessionStatus(sid, 'idle');
    this.live.delete(sid);
    this.core.bus.emit('state');
  }

  private async waitIdle(sid: string, ms: number): Promise<void> {
    const end = this.now() + ms;
    while (this.now() < end) {
      const s = await this.o.sessions.screen(sid).catch(() => '');
      if (classifyScreen(s) === 'ready' && !/esc to interrupt/i.test(s)) return;
      await this.sleep(250);
    }
  }

  private current(sid: string): TaskRow | undefined {
    return this.core.store.tasksFor(sid, ACTIVE).at(-1);
  }
  private busy(sid: string): boolean {
    return this.current(sid) !== undefined;
  }
  private runningCount(): number {
    return new Set(this.core.store.tasksWithStatus(ACTIVE).map((t) => t.session_id)).size;
  }

  /** Starts the session if needed, then pushes the task through the channel. */
  private async dispatch(t: TaskRow): Promise<boolean> {
    const sid = t.session_id;
    if (sid.startsWith('att-')) {
      this.core.store.db.prepare('DELETE FROM tasks WHERE id = ?').run(t.id);
      return (await this.sendAttached(sid, t.text, {})).status === 'sent';
    }
    const slug = sid.replace(/^jw-/, '');
    const model = getSetting(this.core.store.db, `model.${t.id}`) ?? this.core.guard.workerModel(false);
    const up = await this.ensureRunning(slug, model);
    if (!up) {
      this.core.store.updateTask(t.id, { status: 'queued' });
      return false;
    }
    // Context over 60% while idle: /compact before the next task (token saver 8).
    const ctx = this.core.store.getSession(sid)?.context_pct;
    if (ctx !== null && ctx !== undefined && ctx > 60) {
      await this.o.sessions.keys(sid, ['/compact', 'Enter']);
      await this.sleep(1000);
      await this.waitIdle(sid, 120_000);
      this.core.store.setContextPct(sid, null);
    }
    this.core.store.updateTask(t.id, { status: 'sent', started_at: isoNow(this.now()) });
    this.core.store.setSessionStatus(sid, 'busy');
    const l = this.liveOf(sid);
    l.retries = 0;
    l.awaitingSince = this.now();
    l.wrapUpSent = false;
    l.lastActive = this.now();
    this.o.hub.sendMessage(sid, { id: t.id, kind: 'task', text: t.text });
    this.core.bus.emit('state');
    return true;
  }

  async ensureRunning(slug: string, model: string): Promise<boolean> {
    const sid = this.sid(slug);
    const inflight = this.starting.get(sid);
    if (inflight) return inflight;
    const p = (async () => {
      if ((await this.o.sessions.isRunning(sid)) && this.o.hub.isConnected(sid)) return true;
      if (!(await this.o.sessions.isRunning(sid))) {
        this.core.store.setSessionStatus(sid, 'starting');
        const startedBefore = getSetting(this.core.store.db, `started.${sid}`) === '1';
        await this.o.sessions.start({ id: sid, cwd: this.dir(slug), role: 'worker', model, resume: startedBefore });
        setSetting(this.core.store.db, `started.${sid}`, '1');
        const r = await this.o.supervisor.watchStartup(sid);
        if (r !== 'ready') {
          this.core.store.setSessionStatus(sid, r === 'died' ? 'failed' : 'unknown');
          return false;
        }
      }
      const connected = await this.waitChannel(sid, this.o.channelTimeoutMs ?? 30_000);
      if (!connected) {
        this.o.supervisor.o.alert(sid, `${this.projectName(sid)} started but its JARVIS channel never connected.`);
        this.core.store.setSessionStatus(sid, 'unknown');
        return false;
      }
      this.core.store.setSessionStatus(sid, 'idle');
      return true;
    })();
    this.starting.set(sid, p);
    try { return await p; } finally { this.starting.delete(sid); }
  }

  private async waitChannel(sid: string, ms: number): Promise<boolean> {
    const end = this.now() + ms;
    while (this.now() <= end) {
      if (this.o.hub.isConnected(sid)) return true;
      await this.sleep(100);
    }
    return this.o.hub.isConnected(sid);
  }

  /** Sends the next queued task to any free session, within the Guard's parallel limit. */
  async dispatchNext(): Promise<void> {
    const queued = this.core.store.tasksWithStatus(['queued']).filter((t) => !t.overnight || this.overnightOk());
    for (const t of queued) {
      if (this.runningCount() >= this.core.guard.maxParallel()) return;
      if (this.busy(t.session_id)) continue;
      if (!this.core.guard.checkNewTask({}).allow) return;
      await this.dispatch(t);
    }
  }

  /** Router-only / reserve line: running tasks get wrap_up (Section 10.2). */
  wrapUpAll(reason: string): void {
    for (const t of this.core.store.tasksWithStatus(ACTIVE)) {
      const l = this.liveOf(t.session_id);
      if (l.wrapUpSent) continue;
      l.wrapUpSent = true;
      this.o.hub.sendMessage(t.session_id, { id: randomUUID(), kind: 'wrap_up', text: `Wrap up now: ${reason}. Commit, push, and report done within 5 minutes.` });
    }
  }

  /** Phase 6 sets this from the overnight window. */
  overnightOk: () => boolean = () => false;

  // ---------- reports (R9, R13) ----------

  async onReport(sid: string, r: { kind: string; text: string; branch?: string | null; pr_url?: string | null }): Promise<void> {
    const t = this.current(sid);
    const l = this.liveOf(sid);
    l.awaitingSince = undefined;
    l.lastActive = this.now();
    let prOpened = false;
    if (t) {
      if (r.kind === 'started' || r.kind === 'progress') {
        if (t.status === 'sent' || t.status === 'blocked') this.core.store.updateTask(t.id, { status: 'running' });
      } else if (r.kind === 'blocked') {
        this.core.store.updateTask(t.id, { status: 'blocked' });
      } else if (r.kind === 'done') {
        let prUrl = r.pr_url ?? null;
        if (!prUrl && r.branch && this.o.prs) {
          const s = this.core.store.getSession(sid);
          const project = s?.project_slug ? this.core.projectsSvc.get(s.project_slug) : undefined;
          if (project) {
            try {
              const pr = await this.o.prs.open({ repoUrl: project.repo_url, branch: r.branch, title: prTitle(t.text), body: `${r.text}\n\nTask from JARVIS: ${t.text}` });
              prUrl = pr?.url ?? null;
              prOpened = prUrl !== null;
            } catch (err) {
              this.o.log?.warn({ sid, err: (err as Error).message }, 'workers: could not open the PR');
            }
          }
        } else if (prUrl) prOpened = true;
        this.core.store.updateTask(t.id, { status: 'done', summary: r.text, branch: r.branch ?? null, pr_url: prUrl, finished_at: isoNow(this.now()) });
        this.recordBusy(t);
      }
    }
    const waiting = this.core.pendingApprovals().some((a) => a.session_id === sid);
    if (r.kind === 'done' || (!t && r.kind !== 'question')) this.core.store.setSessionStatus(sid, 'idle');
    else this.core.store.setSessionStatus(sid, waiting ? 'waiting_approval' : 'busy');
    this.emitUpdate(sid, t?.id ?? null, r.kind, r.text, { prOpened });
    if (r.kind === 'done') {
      l.retries = 0;
      l.wrapUpSent = false;
      this.expireKeepGoing(sid);
      await this.dispatchNext();
    }
  }

  /** R12: a blocked action becomes an urgent approval update; the verdict goes back exactly once. */
  onPermission(p: { sessionId: string; request_id: string; tool_name: string; description: string; input_preview?: string }): void {
    const fresh = this.core.store.addApproval({
      request_id: p.request_id, session_id: p.sessionId, tool_name: p.tool_name, description: p.description, input_preview: p.input_preview ?? null,
    });
    if (!fresh) return;
    if (p.sessionId !== 'brain') this.core.store.setSessionStatus(p.sessionId, 'waiting_approval');
    const t = this.current(p.sessionId);
    this.emitUpdate(p.sessionId, t?.id ?? null, 'approval', p.description);
  }

  /** session_minutes stands in for per-project usage (Section 9). */
  private recordBusy(t: TaskRow): void {
    if (!t.started_at) return;
    const mins = (this.now() - Date.parse(`${t.started_at.replace(' ', 'T')}Z`)) / 60_000;
    if (mins > 0) addBusyMinutes(this.core.store.db, t.session_id, mins, this.now());
  }

  private expireKeepGoing(sid: string): void {
    this.core.store.db.prepare("UPDATE approvals SET status = 'expired' WHERE session_id = ? AND status = 'pending' AND request_id LIKE 'keep-%'").run(sid);
  }

  emitUpdate(sid: string | null, taskId: string | null, kind: string, text: string, o: { prOpened?: boolean; say?: string; noPush?: boolean } = {}): void {
    const priority = isKind(kind) ? PRIORITY[kind] : 'normal';
    const u = this.core.store.addUpdate({ session_id: sid, task_id: taskId, kind, priority, text });
    const project = sid ? this.projectName(sid) : 'JARVIS';
    // mute_updates silences everything except approval and question (Section 8).
    const muted = this.core.mutedUntil() > this.now() && kind !== 'approval' && kind !== 'question';
    this.core.bus.emit('update', { ...u, speak: !muted && (isKind(kind) ? SPOKEN[kind] : false), say: o.say ?? spokenText(kind, project, text, o), ...(o.noPush ? { noPush: true } : {}) });
    this.core.bus.emit('state');
  }

  // ---------- lifecycle (Section 7.2 table) ----------

  /** Runs every few seconds: report timeouts, task cap, idle exit, dead sessions. */
  async tick(): Promise<void> {
    const now = this.now();
    const reportTimeout = this.o.reportTimeoutMs ?? 60_000;
    for (const t of this.core.store.tasksWithStatus(ACTIVE)) {
      const sid = t.session_id;
      if (sid.startsWith('att-')) {
        if (!this.o.hub.isConnected(sid)) await this.markDead(sid);
        continue;
      }
      if (!(await this.o.sessions.isRunning(sid))) {
        await this.markDead(sid);
        continue;
      }
      const l = this.liveOf(sid);
      // No report within 60 s: retry once, then "not responding".
      if (t.status === 'sent' && l.awaitingSince !== undefined && now - l.awaitingSince >= reportTimeout) {
        if (l.retries === 0) {
          l.retries = 1;
          l.awaitingSince = now;
          this.o.hub.sendMessage(sid, { id: t.id, kind: 'task', text: t.text });
          this.o.log?.warn({ sid }, 'workers: no report in 60 s, resent the task');
        } else {
          l.awaitingSince = undefined;
          this.core.store.setSessionStatus(sid, 'unknown');
          this.emitUpdate(sid, t.id, 'blocked', 'not responding', { say: `${this.projectName(sid)} is not responding.` });
        }
      }
      // Running longer than TASK_MAX_MINUTES: wrap_up, then ask.
      const started = t.started_at ? Date.parse(`${t.started_at.replace(' ', 'T')}Z`) : now;
      if (!l.wrapUpSent && now - started >= this.o.taskMaxMinutes * 60_000) {
        l.wrapUpSent = true;
        this.o.hub.sendMessage(sid, { id: randomUUID(), kind: 'wrap_up', text: 'You have run for a while. Stop starting new work, commit, push, and report done within 5 minutes.' });
        const reqId = `keep-${t.id}`;
        const desc = `keep going after ${this.o.taskMaxMinutes} minutes`;
        if (this.core.store.addApproval({ request_id: reqId, session_id: sid, tool_name: 'jarvis:keep_going', description: desc })) {
          this.emitUpdate(sid, t.id, 'question', `${this.projectName(sid)} has run ${this.o.taskMaxMinutes} minutes. Keep going?`, {
            say: `${this.projectName(sid)} has run ${this.o.taskMaxMinutes} minutes. Keep going?`,
          });
        }
      }
    }
    // Idle for 2 hours: /exit to free memory. The next task restarts with --continue.
    const idleMs = this.o.idleExitMs ?? 2 * 3600_000;
    for (const s of this.core.store.listSessions().filter((x) => x.kind === 'worker' && x.status === 'idle')) {
      const l = this.liveOf(s.id);
      if (now - l.lastActive >= idleMs && (await this.o.sessions.isRunning(s.id))) {
        await this.o.sessions.keys(s.id, ['/exit', 'Enter']);
        this.core.store.setSessionStatus(s.id, 'stopped');
        this.live.delete(s.id);
        this.o.log?.info({ sid: s.id }, 'workers: idle for 2 hours, exited');
      }
    }
    await this.dispatchNext();
  }

  private async checkDead(sid: string): Promise<void> {
    await this.sleep(2000);
    if (!(await this.o.sessions.isRunning(sid))) await this.markDead(sid);
  }

  /** The tmux session died: mark the task failed, alert, restart on the next task. */
  private async markDead(sid: string): Promise<void> {
    const t = this.current(sid);
    const s = this.core.store.getSession(sid);
    if (!t && s?.status !== 'busy') {
      if (s && s.status !== 'stopped') this.core.store.setSessionStatus(sid, 'stopped');
      return;
    }
    if (t) { this.core.store.updateTask(t.id, { status: 'failed', finished_at: isoNow(this.now()) }); this.recordBusy(t); }
    this.core.store.expireApprovals(sid);
    this.core.store.setSessionStatus(sid, 'failed');
    this.live.delete(sid);
    this.emitUpdate(sid, t?.id ?? null, 'failed', 'The session stopped unexpectedly.');
  }

  /** On boot: adopt jw-* tmux sessions that are still running instead of starting duplicates. */
  async adopt(): Promise<void> {
    for (const s of this.core.store.listSessions().filter((x) => x.kind === 'worker')) {
      const running = await this.o.sessions.isRunning(s.id);
      const t = this.current(s.id);
      if (running) {
        this.core.store.setSessionStatus(s.id, t ? 'busy' : 'idle');
        this.liveOf(s.id);
      } else if (t) {
        await this.markDead(s.id);
      } else if (s.status !== 'stopped') {
        this.core.store.setSessionStatus(s.id, 'stopped');
      }
    }
  }

  startTicking(ms = 5000): void {
    this.tickTimer = setInterval(() => void this.tick().catch((e: unknown) => this.o.log?.error({ err: String(e) }, 'workers: tick failed')), ms);
    this.tickTimer.unref();
  }
  stopTicking(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
  }
}

export function writeWorkerSettings(dir: string): void {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'settings.local.json'), `${JSON.stringify(WORKER_SETTINGS, null, 2)}\n`);
}

function prTitle(task: string): string {
  const t = task.replace(/\s+/g, ' ').trim();
  return t.length > 72 ? `${t.slice(0, 69)}...` : t;
}

/** SQLite datetime('now') format, UTC. */
export function isoNow(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
