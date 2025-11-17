import type Database from 'better-sqlite3';

export type InsightState = 'new' | 'acknowledged' | 'resolved';
export type InsightSeverity = 'info' | 'warning' | 'error';

export interface InsightRecord {
  id: string;
  workspaceId: string;
  type: string;
  signature: string;
  state: InsightState;
  severity: InsightSeverity;
  evidence: InsightEvidence[];
  recommendations: string[];
  lastTriggeredAt: number;
  acknowledgedAt?: number;
  resolvedAt?: number;
}

export interface InsightEvidence {
  sessionId: string;
  requestId: string;
  turnIndex: number;
  commandText: string;
  timestamp: number;
}

export class InsightRepository {
  private readonly upsertStmt;
  private readonly listStmt;
  private readonly getStmt;
  private readonly getByIdStmt;
  private readonly updateStateStmt;

  constructor(private readonly db: Database.Database) {
    this.upsertStmt = db.prepare(`
      INSERT INTO insights (
        id,
        workspace_id,
        type,
        signature,
        state,
        severity,
        evidence,
        recommendations,
        last_triggered_at,
        acknowledged_at,
        resolved_at
      ) VALUES (
        @id,
        @workspace_id,
        @type,
        @signature,
        @state,
        @severity,
        @evidence,
        @recommendations,
        @last_triggered_at,
        @acknowledged_at,
        @resolved_at
      ) ON CONFLICT(id) DO UPDATE SET
        state = excluded.state,
        severity = excluded.severity,
        evidence = excluded.evidence,
        recommendations = excluded.recommendations,
        last_triggered_at = excluded.last_triggered_at,
        acknowledged_at = excluded.acknowledged_at,
        resolved_at = excluded.resolved_at
    `);

    this.listStmt = db.prepare(`
      SELECT * FROM insights
      WHERE workspace_id = @workspace_id
      ORDER BY last_triggered_at DESC
    `);

    this.getStmt = db.prepare(
      'SELECT * FROM insights WHERE workspace_id = ? AND type = ? AND signature = ? LIMIT 1'
    );

    this.getByIdStmt = db.prepare('SELECT * FROM insights WHERE id = ? LIMIT 1');

    this.updateStateStmt = db.prepare(`
      UPDATE insights
      SET state = @state,
          acknowledged_at = @acknowledged_at,
          resolved_at = @resolved_at,
          last_triggered_at = CASE WHEN @state = 'resolved' THEN last_triggered_at ELSE last_triggered_at END
      WHERE id = @id
    `);
  }

  upsert(record: InsightRecord) {
    this.upsertStmt.run(serialize(record));
  }

  listByWorkspace(workspaceId: string): InsightRecord[] {
    const rows = this.listStmt.all({ workspace_id: workspaceId }) as InsightRow[];
    return rows.map(deserialize);
  }

  getBySignature(workspaceId: string, type: string, signature: string): InsightRecord | undefined {
    const row = this.getStmt.get(workspaceId, type, signature) as InsightRow | undefined;
    return row ? deserialize(row) : undefined;
  }

  getById(id: string): InsightRecord | undefined {
    const row = this.getByIdStmt.get(id) as InsightRow | undefined;
    return row ? deserialize(row) : undefined;
  }

  updateState(id: string, state: InsightState, timestamps: { acknowledgedAt?: number; resolvedAt?: number }) {
    this.updateStateStmt.run({
      id,
      state,
      acknowledged_at: timestamps.acknowledgedAt ?? null,
      resolved_at: timestamps.resolvedAt ?? null,
    });
  }
}

interface InsightRow {
  id: string;
  workspace_id: string;
  type: string;
  signature: string;
  state: InsightState;
  severity: InsightSeverity;
  evidence: string;
  recommendations: string | null;
  last_triggered_at: number;
  acknowledged_at: number | null;
  resolved_at: number | null;
}

function serialize(record: InsightRecord) {
  return {
    id: record.id,
    workspace_id: record.workspaceId,
    type: record.type,
    signature: record.signature,
    state: record.state,
    severity: record.severity,
    evidence: JSON.stringify(record.evidence ?? []),
    recommendations: JSON.stringify(record.recommendations ?? []),
    last_triggered_at: record.lastTriggeredAt,
    acknowledged_at: record.acknowledgedAt ?? null,
    resolved_at: record.resolvedAt ?? null,
  } satisfies Record<string, unknown>;
}

function deserialize(row: InsightRow): InsightRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    type: row.type,
    signature: row.signature,
    state: row.state,
    severity: row.severity,
    evidence: JSON.parse(row.evidence ?? '[]'),
    recommendations: JSON.parse(row.recommendations ?? '[]'),
    lastTriggeredAt: row.last_triggered_at,
    acknowledgedAt: row.acknowledged_at ?? undefined,
    resolvedAt: row.resolved_at ?? undefined,
  } satisfies InsightRecord;
}

// placeholder for future filtering helpers
