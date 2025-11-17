import type Database from 'better-sqlite3';

export type ViewFocus = 'instructions' | 'alerts' | 'chronology' | 'research';
export type ViewOutputFormat = 'markdown' | 'json';
export type ViewRunStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface ViewDefinitionRecord {
  id: string;
  workspaceId: string;
  name: string;
  focus: ViewFocus;
  windowRadius: number;
  outputFormat: ViewOutputFormat;
  destination: string;
  persist: boolean;
  redactRules: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ViewRunRecord {
  id: string;
  viewId: string;
  sessionIds: string[];
  artifactPath?: string;
  status: ViewRunStatus;
  durationMs: number;
  checksum?: string;
  createdAt: number;
}

export class ViewRepository {
  private readonly upsertDefinitionStmt;
  private readonly listDefinitionsStmt;
  private readonly getDefinitionStmt;
  private readonly insertRunStmt;
  private readonly deleteDefinitionStmt;

  constructor(private readonly db: Database.Database) {
    this.upsertDefinitionStmt = db.prepare(`
      INSERT INTO view_definitions (
        id,
        workspace_id,
        name,
        focus,
        window_radius,
        output_format,
        destination,
        persist,
        redact_rules,
        created_at,
        updated_at
      ) VALUES (
        @id,
        @workspace_id,
        @name,
        @focus,
        @window_radius,
        @output_format,
        @destination,
        @persist,
        @redact_rules,
        @created_at,
        @updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        name = excluded.name,
        focus = excluded.focus,
        window_radius = excluded.window_radius,
        output_format = excluded.output_format,
        destination = excluded.destination,
        persist = excluded.persist,
        redact_rules = excluded.redact_rules,
        updated_at = excluded.updated_at
      WHERE view_definitions.destination != excluded.destination
        OR view_definitions.window_radius != excluded.window_radius
        OR view_definitions.focus != excluded.focus
        OR view_definitions.output_format != excluded.output_format
        OR view_definitions.persist != excluded.persist
        OR view_definitions.redact_rules != excluded.redact_rules;
    `);

    this.listDefinitionsStmt = db.prepare(
      'SELECT * FROM view_definitions WHERE (@workspace_id IS NULL OR workspace_id = @workspace_id) ORDER BY name ASC'
    );
    this.getDefinitionStmt = db.prepare('SELECT * FROM view_definitions WHERE id = ?');
    this.insertRunStmt = db.prepare(`
      INSERT INTO view_runs (
        id,
        view_id,
        session_ids,
        artifact_path,
        status,
        duration_ms,
        checksum,
        created_at
      ) VALUES (
        @id,
        @view_id,
        @session_ids,
        @artifact_path,
        @status,
        @duration_ms,
        @checksum,
        @created_at
      )
    `);

    this.deleteDefinitionStmt = db.prepare('DELETE FROM view_definitions WHERE id = ?');
  }

  upsertDefinition(record: ViewDefinitionRecord) {
    this.upsertDefinitionStmt.run(serializeDefinition(record));
  }

  listDefinitions(workspaceId?: string): ViewDefinitionRecord[] {
    const rows = this.listDefinitionsStmt.all({ workspace_id: workspaceId ?? null }) as ViewDefinitionRow[];
    return rows.map(deserializeDefinition);
  }

  getDefinition(id: string): ViewDefinitionRecord | undefined {
    const row = this.getDefinitionStmt.get(id) as ViewDefinitionRow | undefined;
    return row ? deserializeDefinition(row) : undefined;
  }

  recordRun(run: ViewRunRecord) {
    this.insertRunStmt.run(serializeRun(run));
  }

  deleteDefinition(id: string) {
    this.deleteDefinitionStmt.run(id);
  }
}

interface ViewDefinitionRow {
  id: string;
  workspace_id: string;
  name: string;
  focus: ViewFocus;
  window_radius: number;
  output_format: ViewOutputFormat;
  destination: string;
  persist: number;
  redact_rules: string;
  created_at: number;
  updated_at: number;
}

interface ViewRunRow {
  id: string;
  view_id: string;
  session_ids: string;
  artifact_path: string | null;
  status: ViewRunStatus;
  duration_ms: number;
  checksum: string | null;
  created_at: number;
}

function serializeDefinition(record: ViewDefinitionRecord) {
  return {
    id: record.id,
    workspace_id: record.workspaceId,
    name: record.name,
    focus: record.focus,
    window_radius: record.windowRadius,
    output_format: record.outputFormat,
    destination: record.destination,
    persist: record.persist ? 1 : 0,
    redact_rules: JSON.stringify(record.redactRules ?? []),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  } satisfies Record<string, unknown>;
}

function deserializeDefinition(row: ViewDefinitionRow): ViewDefinitionRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    focus: row.focus,
    windowRadius: row.window_radius,
    outputFormat: row.output_format,
    destination: row.destination,
    persist: row.persist === 1,
    redactRules: JSON.parse(row.redact_rules),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } satisfies ViewDefinitionRecord;
}

function serializeRun(record: ViewRunRecord) {
  return {
    id: record.id,
    view_id: record.viewId,
    session_ids: JSON.stringify(record.sessionIds ?? []),
    artifact_path: record.artifactPath ?? null,
    status: record.status,
    duration_ms: record.durationMs,
    checksum: record.checksum ?? null,
    created_at: record.createdAt,
  } satisfies Record<string, unknown>;
}

export function deserializeRun(row: ViewRunRow): ViewRunRecord {
  return {
    id: row.id,
    viewId: row.view_id,
    sessionIds: JSON.parse(row.session_ids),
    artifactPath: row.artifact_path ?? undefined,
    status: row.status,
    durationMs: row.duration_ms,
    checksum: row.checksum ?? undefined,
    createdAt: row.created_at,
  } satisfies ViewRunRecord;
}
