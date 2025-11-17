import type Database from 'better-sqlite3';
import type { PromptRole } from '../types/copilot.js';

export interface PromptTurnRecord {
  id: string;
  sessionId: string;
  turnIndex: number;
  role: PromptRole;
  text: string;
  timestamp: number;
}

export class PromptTurnRepository {
  constructor(private readonly db: Database.Database) {}

  getBySessionIds(sessionIds: string[]): PromptTurnRecord[] {
    if (sessionIds.length === 0) {
      return [];
    }
    const placeholders = sessionIds.map(() => '?').join(',');
    const stmt = this.db.prepare(`
      SELECT id, session_id, turn_index, role, text, timestamp
      FROM prompt_turns
      WHERE session_id IN (${placeholders})
    `);
    const rows = stmt.all(...sessionIds) as PromptTurnRow[];
    return rows.map(deserialize);
  }
}

interface PromptTurnRow {
  id: string;
  session_id: string;
  turn_index: number;
  role: PromptRole;
  text: string;
  timestamp: number;
}

function deserialize(row: PromptTurnRow): PromptTurnRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    turnIndex: row.turn_index,
    role: row.role,
    text: row.text,
    timestamp: row.timestamp,
  } satisfies PromptTurnRecord;
}
