CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, aliases TEXT NOT NULL DEFAULT '[]',
  repo_url TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                      -- 'brain' | 'jw-<slug>' | 'att-<device>-<n>' | cloud session id
  kind TEXT NOT NULL,                       -- brain|worker|attached|cloud
  project_slug TEXT, label TEXT NOT NULL, url TEXT,
  status TEXT NOT NULL DEFAULT 'stopped',   -- stopped|starting|idle|busy|waiting_approval|failed|unknown
  context_pct REAL, last_seen_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',    -- queued|sent|running|done|blocked|failed|stopped|guard_blocked
  overnight INTEGER NOT NULL DEFAULT 0, summary TEXT, branch TEXT, pr_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), started_at TEXT, finished_at TEXT);
CREATE TABLE IF NOT EXISTS updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, task_id TEXT,
  kind TEXT NOT NULL, priority TEXT NOT NULL, text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS approvals (
  request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tool_name TEXT NOT NULL,
  description TEXT NOT NULL, input_preview TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending|allow|deny|expired
  created_at TEXT NOT NULL DEFAULT (datetime('now')), answered_at TEXT);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, channel TEXT NOT NULL,
  handled_by TEXT NOT NULL,                 -- router|brain
  content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS usage_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT,
  five_hour_pct REAL, five_hour_resets_at INTEGER, seven_day_pct REAL, seven_day_resets_at INTEGER,
  context_pct REAL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS session_minutes (
  session_id TEXT NOT NULL, day TEXT NOT NULL, busy_minutes REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, day));
