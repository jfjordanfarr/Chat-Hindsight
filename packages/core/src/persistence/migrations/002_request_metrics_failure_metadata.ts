import type Database from 'better-sqlite3';
import type { Migration } from './types.js';

export const migration002: Migration = {
  id: '002_request_metrics_failure_metadata',
  up: (db: Database.Database) => {
    ensureColumn(db, 'request_metrics', 'failure_reasons', "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, 'request_metrics', 'terminal_invocations', "TEXT NOT NULL DEFAULT '[]'");
    ensureColumn(db, 'request_metrics', 'undo_stop_count', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(db, 'request_metrics', 'terminal_failure_count', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(db, 'request_metrics', 'terminal_success_count', 'INTEGER NOT NULL DEFAULT 0');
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
