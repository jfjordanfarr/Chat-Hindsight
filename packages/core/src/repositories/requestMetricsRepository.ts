import type Database from 'better-sqlite3';
import type { ClassifiedTerminalInvocation } from '../telemetry/requestMetricsRecorder.js';

export interface RequestMetricRecord {
  id: string;
  sessionId: string;
  requestId: string;
  turnIndex: number;
  responseKindCounts: Record<string, number>;
  firstResponseKeys: Record<string, string[]>;
  messagePartKeys: string[];
  messagePartKinds: string[];
  variableKinds: string[];
  toolNames: string[];
  todoSnapshotCount: number;
  createdAt: number;
  commandLines: string[];
  failureReasons: string[];
  terminalInvocations: ClassifiedTerminalInvocation[];
  undoStopCount: number;
  terminalFailureCount: number;
  terminalSuccessCount: number;
}

export class RequestMetricsRepository {
  constructor(private readonly db: Database.Database) {}

  getBySessionIds(sessionIds: string[]): RequestMetricRecord[] {
    if (sessionIds.length === 0) {
      return [];
    }
    const placeholders = sessionIds.map(() => '?').join(',');
    const stmt = this.db.prepare(`SELECT * FROM request_metrics WHERE session_id IN (${placeholders})`);
    const rows = stmt.all(...sessionIds) as RequestMetricRow[];
    return rows.map(deserialize);
  }
}

interface RequestMetricRow {
  id: string;
  session_id: string;
  request_id: string;
  turn_index: number;
  response_kind_counts: string;
  first_response_keys: string | null;
  message_part_keys: string;
  message_part_kinds: string;
  variable_kinds: string | null;
  tool_names: string | null;
  todo_snapshot_count: number;
  created_at: number;
  command_lines: string | null;
  failure_reasons: string | null;
  terminal_invocations: string | null;
  undo_stop_count: number | null;
  terminal_failure_count: number | null;
  terminal_success_count: number | null;
}

function deserialize(row: RequestMetricRow): RequestMetricRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    requestId: row.request_id,
    turnIndex: row.turn_index,
    responseKindCounts: JSON.parse(row.response_kind_counts ?? '{}'),
    firstResponseKeys: JSON.parse(row.first_response_keys ?? '{}'),
    messagePartKeys: JSON.parse(row.message_part_keys ?? '[]'),
    messagePartKinds: JSON.parse(row.message_part_kinds ?? '[]'),
    variableKinds: JSON.parse(row.variable_kinds ?? '[]'),
    toolNames: JSON.parse(row.tool_names ?? '[]'),
    todoSnapshotCount: row.todo_snapshot_count,
    createdAt: row.created_at,
    commandLines: JSON.parse(row.command_lines ?? '[]'),
    failureReasons: JSON.parse(row.failure_reasons ?? '[]'),
    terminalInvocations: JSON.parse(row.terminal_invocations ?? '[]'),
    undoStopCount: row.undo_stop_count ?? 0,
    terminalFailureCount: row.terminal_failure_count ?? 0,
    terminalSuccessCount: row.terminal_success_count ?? 0,
  } satisfies RequestMetricRecord;
}
