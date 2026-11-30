import { join } from 'node:path';
import type { CloudAdapter } from '../adapters/types.js';
import type { Core, CloudPort } from '../core.js';
import { GitHub, type RepoRef } from './github.js';
import { getSetting, setSetting } from '../db/db.js';

export interface ActivitySource {
  recentActivity(p: RepoRef & { since: Date }): Promise<{
    branches: { name: string; sha: string; date: string }[];
    pulls: { number: number; url: string; title: string; head: string; created_at: string }[];
  }>;
}

export interface CloudOptions {
  core: Core;
  adapter: CloudAdapter;
  projectsDir: string;
  github?: ActivitySource;
  /** Emits a spoken/pushed update (WorkerSupervisor.emitUpdate). */
  emit: (sid: string, kind: string, text: string, say?: string) => void;
  now?: () => number;
  log?: { warn: (o: object, m: string) => void };
}

const QUIET_MS = 3 * 3600_000;

/** Section 7.4: cloud sessions at claude.ai/code. Send-only; results come from GitHub polling. */
export class CloudSessions implements CloudPort {
  private readonly now: () => number;
  private pollTimer?: NodeJS.Timeout;

  constructor(private readonly o: CloudOptions) {
    this.now = o.now ?? Date.now;
  }

  private get core(): Core { return this.o.core; }

  async start(slug: string, task: string): Promise<{ ok: boolean; session_id?: string; url?: string; error?: string }> {
    const project = this.core.projectsSvc.get(slug);
    if (!project) return { ok: false, error: 'no such project' };
    const check = this.core.guard.checkNewTask({});
    if (!check.allow) return { ok: false, error: check.reason };
    try {
      const { sessionId, url } = await this.o.adapter.start({ cwd: join(this.o.projectsDir, slug), task });
      this.core.store.upsertSession({ id: sessionId, kind: 'cloud', project_slug: slug, label: `${project.name} cloud: ${snippet(task)}`, url, status: 'busy' });
      this.markActivity(sessionId);
      this.core.bus.emit('state');
      return { ok: true, session_id: sessionId, url };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /** "Tell that cloud task to …": `session` may be an id, a URL, a project name, or "that"/"last" for the newest. */
  resolveSession(session: string): string | undefined {
    const clouds = this.core.store.listSessions().filter((s) => s.kind === 'cloud')
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const id = parseCloudId(session);
    if (id && clouds.some((c) => c.id === id)) return id;
    const q = session.toLowerCase();
    if (/^(that|this|the|last|latest)?\s*(cloud)?\s*(task|session)?$/.test(q.trim())) return clouds[0]?.id;
    const r = this.core.resolve(session);
    if (r.status === 'found') return clouds.find((c) => c.project_slug === r.project.slug)?.id;
    return clouds.find((c) => c.label.toLowerCase().includes(q))?.id;
  }

  async message(session: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const id = this.resolveSession(session);
    if (!id) return { ok: false, error: 'I could not find that cloud session' };
    const r = await this.o.adapter.send({ sessionId: id, text });
    if (r.ok) {
      this.core.store.setSessionStatus(id, 'busy');
      this.markActivity(id);
    } else {
      this.o.emit(id, 'blocked', r.error ?? 'the follow-up failed', `The cloud follow-up failed: ${r.error ?? 'unknown error'}.`);
    }
    return r;
  }

  /** No Escape for cloud sessions: "stop" sends a follow-up. */
  async stopFor(slug: string): Promise<boolean> {
    const c = this.core.store.listSessions().find((s) => s.kind === 'cloud' && s.project_slug === slug && s.status === 'busy');
    if (!c) return false;
    const r = await this.o.adapter.send({ sessionId: c.id, text: 'Stop now and summarize.' });
    return r.ok;
  }

  /** POST /api/cloud-sessions: adopt an existing session by its claude.ai/code URL. */
  addExisting(url: string, projectSlug?: string, label?: string): { ok: boolean; session_id?: string; error?: string } {
    const id = parseCloudId(url);
    if (!id) return { ok: false, error: 'not a claude.ai/code session URL' };
    const project = projectSlug ? this.core.projectsSvc.get(projectSlug) : undefined;
    this.core.store.upsertSession({
      id, kind: 'cloud', project_slug: project?.slug ?? null, url: `https://claude.ai/code/${id}`,
      label: label ?? `${project?.name ?? 'Cloud'} cloud session`, status: 'busy',
    });
    this.markActivity(id);
    this.core.bus.emit('state');
    return { ok: true, session_id: id };
  }

  private markActivity(id: string): void {
    setSetting(this.core.store.db, `cloud.activity.${id}`, String(this.now()));
  }
  private lastActivity(id: string): number {
    return Number(getSetting(this.core.store.db, `cloud.activity.${id}`) ?? '0');
  }

  /** Every 5 minutes while a cloud session is open: new branches or PRs since it started are spoken as done. */
  async poll(): Promise<void> {
    if (!this.o.github) return;
    for (const s of this.core.store.listSessions().filter((x) => x.kind === 'cloud' && x.status === 'busy')) {
      const project = s.project_slug ? this.core.projectsSvc.get(s.project_slug) : undefined;
      if (!project) continue;
      const since = new Date(`${s.created_at.replace(' ', 'T')}Z`);
      const seenKey = `cloud.seen.${s.id}`;
      const seen = new Set<string>(JSON.parse(getSetting(this.core.store.db, seenKey) ?? '[]') as string[]);
      try {
        const act = await this.o.github.recentActivity({ ...GitHub.parseRepo(project.repo_url), since });
        const fresh: string[] = [];
        for (const p of act.pulls) if (!seen.has(`pr:${p.number}`)) { seen.add(`pr:${p.number}`); fresh.push(`opened PR ${p.url}`); }
        for (const b of act.branches) {
          if (seen.has(`br:${b.name}`) || act.pulls.some((p) => p.head === b.name)) { seen.add(`br:${b.name}`); continue; }
          seen.add(`br:${b.name}`);
          fresh.push(`pushed branch ${b.name}`);
        }
        setSetting(this.core.store.db, seenKey, JSON.stringify([...seen]));
        if (fresh.length) {
          this.markActivity(s.id);
          const text = `The cloud task ${fresh.join(' and ')}.`;
          this.o.emit(s.id, 'done', text, `${project.name}'s cloud task ${fresh.map((f) => f.replace(/ https?:\S+/, '')).join(' and ')}.`);
        }
      } catch (err) {
        this.o.log?.warn({ id: s.id, err: (err as Error).message }, 'cloud: GitHub poll failed');
      }
      if (this.now() - this.lastActivity(s.id) >= QUIET_MS) {
        this.core.store.setSessionStatus(s.id, 'unknown');
        this.core.store.addUpdate({ session_id: s.id, task_id: null, kind: 'progress', priority: 'low', text: 'probably finished, check the app' });
        this.core.bus.emit('state');
      }
    }
  }

  startPolling(ms = 5 * 60_000): void {
    this.pollTimer = setInterval(() => void this.poll(), ms);
    this.pollTimer.unref();
  }
  stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
  }
}

export function parseCloudId(s: string): string | undefined {
  const m = /(session_[A-Za-z0-9_-]+)/.exec(s);
  return m?.[1];
}

function snippet(t: string): string {
  const x = t.replace(/\s+/g, ' ').trim();
  return x.length > 40 ? `${x.slice(0, 37)}...` : x;
}
