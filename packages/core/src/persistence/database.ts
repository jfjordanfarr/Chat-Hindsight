import Database from 'better-sqlite3';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { migrations, type Migration } from './migrations/index.js';

export interface DatabaseOptions {
  workspaceRoot?: string;
  dbPath?: string;
  readOnly?: boolean;
  extraMigrations?: Migration[];
}

export async function openDatabase(options: DatabaseOptions = {}): Promise<Database.Database> {
  const dbPath = options.dbPath ?? getDefaultDatabasePath(options.workspaceRoot);
  await mkdir(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath, {
    readonly: options.readOnly ?? false,
    fileMustExist: (options.readOnly ?? false) && !(options.extraMigrations?.length),
  });

  configurePragmas(db);
  applyMigrations(db, [...migrations, ...(options.extraMigrations ?? [])]);
  return db;
}

export function getDefaultDatabasePath(workspaceRoot = process.cwd()): string {
  return path.join(workspaceRoot, '.chat-hindsight', 'cache.db');
}

function configurePragmas(db: Database.Database) {
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
}

function applyMigrations(db: Database.Database, pendingMigrations: Migration[]) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS applied_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)' // ensures table exists before we record
  );
  const appliedRows = db.prepare('SELECT id FROM applied_migrations').all() as { id: string }[];
  const applied = new Set<string>(appliedRows.map((row) => row.id));
  const insert = db.prepare('INSERT INTO applied_migrations (id, applied_at) VALUES (?, ?)');

  const transaction = db.transaction((migrationsToRun: Migration[]) => {
    for (const migration of migrationsToRun) {
      if (applied.has(migration.id)) continue;
      migration.up(db);
      insert.run(migration.id, Date.now());
    }
  });

  transaction(pendingMigrations);
}

export function closeDatabase(db: Database.Database) {
  db.close();
}

export type { Migration } from './migrations/index.js';
