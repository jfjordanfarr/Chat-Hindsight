import type Database from 'better-sqlite3';
import type { Migration } from './types.js';

const SQL = `
CREATE TABLE IF NOT EXISTS applied_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  workspace_storage_hash TEXT NOT NULL,
  source_session_id TEXT NOT NULL,
  session_title TEXT,
  initial_location TEXT NOT NULL,
  responder_username TEXT NOT NULL,
  path TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  response_kind_counts TEXT NOT NULL,
  todo_snapshot_count INTEGER NOT NULL DEFAULT 0,
  tool_names TEXT NOT NULL DEFAULT '[]',
  is_imported INTEGER NOT NULL DEFAULT 0,
  creation_date INTEGER NOT NULL,
  last_message_date INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','ingesting','summarized','error')),
  last_processed_offset INTEGER NOT NULL DEFAULT 0,
  checksum TEXT,
  pending_windows INTEGER NOT NULL DEFAULT 0,
  first_detected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, source_session_id)
);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_id);

CREATE TABLE IF NOT EXISTS prompt_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  turn_index INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  tool_calls TEXT,
  git_context TEXT,
  message_part_kinds TEXT,
  variable_kinds TEXT,
  timestamp INTEGER NOT NULL,
  UNIQUE(session_id, turn_index)
);
CREATE INDEX IF NOT EXISTS idx_prompt_turns_session ON prompt_turns(session_id);

CREATE TABLE IF NOT EXISTS request_metrics (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  response_kind_counts TEXT NOT NULL,
  first_response_keys TEXT,
  message_part_keys TEXT NOT NULL,
  message_part_kinds TEXT NOT NULL,
  variable_kinds TEXT,
  tool_names TEXT,
  todo_snapshot_count INTEGER NOT NULL DEFAULT 0,
  command_lines TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  UNIQUE(session_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_request_metrics_session ON request_metrics(session_id);

CREATE TABLE IF NOT EXISTS view_definitions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  focus TEXT NOT NULL,
  window_radius INTEGER NOT NULL,
  output_format TEXT NOT NULL,
  destination TEXT NOT NULL,
  persist INTEGER NOT NULL DEFAULT 1,
  redact_rules TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, name)
);

CREATE TABLE IF NOT EXISTS narrative_windows (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  view_id TEXT NOT NULL REFERENCES view_definitions(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  summary_markdown TEXT NOT NULL,
  quotes TEXT NOT NULL,
  artifact_path TEXT,
  checksum TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(session_id, view_id, window_start, window_end)
);
CREATE INDEX IF NOT EXISTS idx_narrative_windows_session ON narrative_windows(session_id);

CREATE TABLE IF NOT EXISTS view_runs (
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES view_definitions(id) ON DELETE CASCADE,
  session_ids TEXT NOT NULL,
  artifact_path TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','running','succeeded','failed')),
  duration_ms INTEGER NOT NULL DEFAULT 0,
  checksum TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_view_runs_view ON view_runs(view_id);

CREATE TABLE IF NOT EXISTS insights (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  signature TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('new','acknowledged','resolved')),
  severity TEXT NOT NULL CHECK(severity IN ('info','warning','error')),
  evidence TEXT NOT NULL,
  recommendations TEXT,
  last_triggered_at INTEGER NOT NULL,
  acknowledged_at INTEGER,
  resolved_at INTEGER,
  UNIQUE(workspace_id, type, signature)
);
CREATE INDEX IF NOT EXISTS idx_insights_state ON insights(state);

CREATE TABLE IF NOT EXISTS schema_snapshots (
  version TEXT PRIMARY KEY,
  detected_at INTEGER NOT NULL,
  fields TEXT NOT NULL,
  diff_from TEXT,
  breaking_changes TEXT
);

CREATE TABLE IF NOT EXISTS llm_invocations (
  id TEXT PRIMARY KEY,
  model_adapter TEXT NOT NULL,
  model_name TEXT NOT NULL,
  prompt_checksum TEXT NOT NULL,
  response_checksum TEXT,
  duration_ms INTEGER NOT NULL,
  token_estimate INTEGER,
  status TEXT NOT NULL CHECK(status IN ('succeeded','failed')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_llm_invocations_status ON llm_invocations(status);
`;

export const migration001: Migration = {
  id: '001_init',
  up: (db: Database.Database) => {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(SQL);
    ensureColumn(db, 'request_metrics', 'command_lines', "TEXT NOT NULL DEFAULT '[]'");
  },
};

function ensureColumn(db: Database.Database, table: string, column: string, definition: string) {
  const infoStmt = db.prepare(`PRAGMA table_info(${table})`);
  const columns = infoStmt.all() as Array<{ name: string }>;
  const exists = columns.some((col) => col.name === column);
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
