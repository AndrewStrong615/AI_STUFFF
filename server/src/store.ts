import type { DB } from './db/db.js';
import type { ApprovalView, SessionView } from './protocol.js';
import type { UpdateRow } from './bus.js';

export interface MessageRow {
  id: number; role: 'user' | 'assistant'; channel: string; handled_by: 'router' | 'brain'; content: string; created_at: string;
}
export interface TaskRow {
  id: string; session_id: string; text: string; status: string; overnight: number; summary: string | null;
  branch: string | null; pr_url: string | null; created_at: string; started_at: string | null; finished_at: string | null;
}
export interface SessionRow {
  id: string; kind: 'brain' | 'worker' | 'attached' | 'cloud'; project_slug: string | null; label: string;
  url: string | null; status: string; context_pct: number | null; last_seen_at: string | null; created_at: string;
}

/** Thin typed wrappers over the Section 9 tables. */
export class Store {
  constructor(readonly db: DB, private readonly now: () => number = Date.now) {}

  /** SQLite datetime('now') format, from the injected clock so tests can move time. */
  nowIso(): string {
    return new Date(this.now()).toISOString().slice(0, 19).replace('T', ' ');
  }

  // messages
  addMessage(m: { role: 'user' | 'assistant'; channel: string; handled_by: 'router' | 'brain'; content: string }): MessageRow {
    const r = this.db.prepare('INSERT INTO messages (role, channel, handled_by, content, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *')
      .get(m.role, m.channel, m.handled_by, m.content, this.nowIso());
    return r as MessageRow;
  }
  recentMessages(limit: number): MessageRow[] {
    const rows = this.db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT ?').all(limit) as MessageRow[];
    return rows.reverse();
  }
  lastAssistantMessage(): MessageRow | undefined {
    return this.db.prepare("SELECT * FROM messages WHERE role = 'assistant' ORDER BY id DESC LIMIT 1").get() as MessageRow | undefined;
  }

  // updates
  addUpdate(u: { session_id: string | null; task_id: string | null; kind: string; priority: string; text: string }): UpdateRow {
    return this.db.prepare('INSERT INTO updates (session_id, task_id, kind, priority, text, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .get(u.session_id, u.task_id, u.kind, u.priority, u.text, this.nowIso()) as UpdateRow;
  }
  updatesSince(id: number, limit = 500): UpdateRow[] {
    return this.db.prepare('SELECT * FROM updates WHERE id > ? ORDER BY id ASC LIMIT ?').all(id, limit) as UpdateRow[];
  }
  lastReport(sessionId: string): UpdateRow | undefined {
    return this.db.prepare(
      "SELECT * FROM updates WHERE session_id = ? AND kind IN ('started','progress','done','blocked','question','failed') ORDER BY id DESC LIMIT 1",
    ).get(sessionId) as UpdateRow | undefined;
  }
  reports(sessionId: string, limit: number): UpdateRow[] {
    return this.db.prepare(
      "SELECT * FROM updates WHERE session_id = ? AND kind IN ('started','progress','done','blocked','question','failed') ORDER BY id DESC LIMIT ?",
    ).all(sessionId, limit) as UpdateRow[];
  }

  // approvals
  pendingApprovals(): (ApprovalView & { project_slug: string | null })[] {
    return this.db.prepare(
      `SELECT a.request_id, a.session_id, s.project_slug, COALESCE(p.name, s.label, a.session_id) AS project, a.tool_name,
              a.description, a.input_preview, a.created_at
         FROM approvals a LEFT JOIN sessions s ON s.id = a.session_id LEFT JOIN projects p ON p.slug = s.project_slug
        WHERE a.status = 'pending' ORDER BY a.created_at ASC, a.rowid ASC`,
    ).all() as (ApprovalView & { project_slug: string | null })[];
  }
  addApproval(a: { request_id: string; session_id: string; tool_name: string; description: string; input_preview?: string | null }): boolean {
    const r = this.db.prepare(
      'INSERT OR IGNORE INTO approvals (request_id, session_id, tool_name, description, input_preview, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(a.request_id, a.session_id, a.tool_name, a.description, a.input_preview ?? null, this.nowIso());
    return r.changes === 1;
  }
  /** Returns the session id when the approval was pending and is now answered; undefined otherwise (answers once). */
  answerApproval(requestId: string, decision: 'allow' | 'deny'): string | undefined {
    const r = this.db.prepare(
      "UPDATE approvals SET status = ?, answered_at = ? WHERE request_id = ? AND status = 'pending' RETURNING session_id",
    ).get(decision, this.nowIso(), requestId) as { session_id: string } | undefined;
    return r?.session_id;
  }
  expireApprovals(sessionId: string): void {
    this.db.prepare("UPDATE approvals SET status = 'expired' WHERE session_id = ? AND status = 'pending'").run(sessionId);
  }

  // sessions
  upsertSession(s: { id: string; kind: SessionRow['kind']; project_slug?: string | null; label: string; url?: string | null; status?: string }): void {
    this.db.prepare(
      `INSERT INTO sessions (id, kind, project_slug, label, url, status) VALUES (@id, @kind, @project_slug, @label, @url, @status)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, project_slug = excluded.project_slug, label = excluded.label,
         url = COALESCE(excluded.url, sessions.url), status = excluded.status`,
    ).run({ project_slug: null, url: null, status: 'stopped', ...s });
  }
  getSession(id: string): SessionRow | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }
  setSessionStatus(id: string, status: string): void {
    this.db.prepare('UPDATE sessions SET status = ?, last_seen_at = ? WHERE id = ?').run(status, this.nowIso(), id);
  }
  touchSession(id: string): void {
    this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(this.nowIso(), id);
  }
  setContextPct(id: string, pct: number | null): void {
    this.db.prepare('UPDATE sessions SET context_pct = ? WHERE id = ?').run(pct, id);
  }
  listSessions(): SessionRow[] {
    return this.db.prepare("SELECT * FROM sessions ORDER BY CASE kind WHEN 'brain' THEN 0 WHEN 'worker' THEN 1 WHEN 'attached' THEN 2 ELSE 3 END, label").all() as SessionRow[];
  }
  sessionViews(): SessionView[] {
    return this.listSessions().map((s) => ({ ...s, last_report: this.lastReport(s.id)?.text ?? null }));
  }

  // tasks
  addTask(t: { id: string; session_id: string; text: string; status: string; overnight?: boolean }): TaskRow {
    return this.db.prepare('INSERT INTO tasks (id, session_id, text, status, overnight, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .get(t.id, t.session_id, t.text, t.status, t.overnight ? 1 : 0, this.nowIso()) as TaskRow;
  }
  getTask(id: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
  }
  updateTask(id: string, f: Partial<Omit<TaskRow, 'id'>>): void {
    const keys = Object.keys(f);
    if (keys.length === 0) return;
    this.db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...f, id });
  }
  tasksFor(sessionId: string, statuses: string[]): TaskRow[] {
    const qs = statuses.map(() => '?').join(',');
    return this.db.prepare(`SELECT * FROM tasks WHERE session_id = ? AND status IN (${qs}) ORDER BY created_at ASC, rowid ASC`)
      .all(sessionId, ...statuses) as TaskRow[];
  }
  tasksWithStatus(statuses: string[]): TaskRow[] {
    const qs = statuses.map(() => '?').join(',');
    return this.db.prepare(`SELECT * FROM tasks WHERE status IN (${qs}) ORDER BY created_at ASC, rowid ASC`).all(...statuses) as TaskRow[];
  }
  lastFinishedTask(sessionId: string): TaskRow | undefined {
    return this.db.prepare("SELECT * FROM tasks WHERE session_id = ? AND status IN ('done','failed','stopped','blocked') ORDER BY COALESCE(finished_at, created_at) DESC, rowid DESC LIMIT 1")
      .get(sessionId) as TaskRow | undefined;
  }
}
