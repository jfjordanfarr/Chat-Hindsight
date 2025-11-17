import type Database from 'better-sqlite3';

export type SessionStatus = 'pending' | 'ingesting' | 'summarized' | 'error';

export interface SessionRecord {
  id: string;
  workspaceId: string;
  workspaceStorageHash: string;
  sourceSessionId: string;
  sessionTitle?: string;
  initialLocation: string;
  responderUsername: string;
  path: string;
  schemaVersion: string;
  requestCount: number;
  responseKindCounts: Record<string, number>;
  todoSnapshotCount: number;
  toolNames: string[];
  isImported: boolean;
  creationDate: number;
  lastMessageDate: number;
  status: SessionStatus;
  lastProcessedOffset: number;
  checksum?: string;
  pendingWindows: number;
  firstDetectedAt: number;
  updatedAt: number;
}

export interface ListSessionsParams {
  workspaceId?: string;
  status?: SessionStatus;
  limit?: number;
}

export class SessionRepository {
  private readonly insertStmt;
  private readonly selectByIdStmt;
  private readonly listStmt;

  constructor(private readonly db: Database.Database) {
    this.insertStmt = db.prepare(`
      INSERT INTO sessions (
        id,
        workspace_id,
        workspace_storage_hash,
        source_session_id,
        session_title,
        initial_location,
        responder_username,
        path,
        schema_version,
        request_count,
        response_kind_counts,
        todo_snapshot_count,
        tool_names,
        is_imported,
        creation_date,
        last_message_date,
        status,
        last_processed_offset,
        checksum,
        pending_windows,
        first_detected_at,
        updated_at
      ) VALUES (
        @id,
        @workspace_id,
        @workspace_storage_hash,
        @source_session_id,
        @session_title,
        @initial_location,
        @responder_username,
        @path,
        @schema_version,
        @request_count,
        @response_kind_counts,
        @todo_snapshot_count,
        @tool_names,
        @is_imported,
        @creation_date,
        @last_message_date,
        @status,
        @last_processed_offset,
        @checksum,
        @pending_windows,
        @first_detected_at,
        @updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        workspace_storage_hash = excluded.workspace_storage_hash,
        source_session_id = excluded.source_session_id,
        session_title = excluded.session_title,
        initial_location = excluded.initial_location,
        responder_username = excluded.responder_username,
        path = excluded.path,
        schema_version = excluded.schema_version,
        request_count = excluded.request_count,
        response_kind_counts = excluded.response_kind_counts,
        todo_snapshot_count = excluded.todo_snapshot_count,
        tool_names = excluded.tool_names,
        is_imported = excluded.is_imported,
        creation_date = excluded.creation_date,
        last_message_date = excluded.last_message_date,
        status = excluded.status,
        last_processed_offset = excluded.last_processed_offset,
        checksum = excluded.checksum,
        pending_windows = excluded.pending_windows,
        first_detected_at = excluded.first_detected_at,
        updated_at = excluded.updated_at
      WHERE sessions.checksum IS NULL
        OR excluded.checksum IS NULL
        OR sessions.checksum != excluded.checksum
        OR sessions.status != excluded.status
        OR sessions.last_processed_offset != excluded.last_processed_offset
        OR sessions.pending_windows != excluded.pending_windows;
    `);

    this.selectByIdStmt = db.prepare('SELECT * FROM sessions WHERE id = ?');
    this.listStmt = db.prepare(
      'SELECT * FROM sessions WHERE (@workspace_id IS NULL OR workspace_id = @workspace_id) AND (@status IS NULL OR status = @status) ORDER BY updated_at DESC LIMIT @limit'
    );
  }

  upsert(record: SessionRecord) {
    this.insertStmt.run(serialize(record));
  }

  getById(id: string): SessionRecord | undefined {
    const row = this.selectByIdStmt.get(id) as SessionRow | undefined;
    return row ? deserialize(row) : undefined;
  }

  list(params: ListSessionsParams = {}): SessionRecord[] {
    const rowLimit = params.limit ?? 50;
    const rows = this.listStmt.all({
      workspace_id: params.workspaceId ?? null,
      status: params.status ?? null,
      limit: rowLimit,
    }) as SessionRow[];
    return rows.map(deserialize);
  }
}

interface SessionRow {
  id: string;
  workspace_id: string;
  workspace_storage_hash: string;
  source_session_id: string;
  session_title: string | null;
  initial_location: string;
  responder_username: string;
  path: string;
  schema_version: string;
  request_count: number;
  response_kind_counts: string;
  todo_snapshot_count: number;
  tool_names: string;
  is_imported: number;
  creation_date: number;
  last_message_date: number;
  status: SessionStatus;
  last_processed_offset: number;
  checksum: string | null;
  pending_windows: number;
  first_detected_at: number;
  updated_at: number;
}

function serialize(record: SessionRecord) {
  return {
    id: record.id,
    workspace_id: record.workspaceId,
    workspace_storage_hash: record.workspaceStorageHash,
    source_session_id: record.sourceSessionId,
    session_title: record.sessionTitle ?? null,
    initial_location: record.initialLocation,
    responder_username: record.responderUsername,
    path: record.path,
    schema_version: record.schemaVersion,
    request_count: record.requestCount,
    response_kind_counts: JSON.stringify(record.responseKindCounts ?? {}),
    todo_snapshot_count: record.todoSnapshotCount,
    tool_names: JSON.stringify(record.toolNames ?? []),
    is_imported: record.isImported ? 1 : 0,
    creation_date: record.creationDate,
    last_message_date: record.lastMessageDate,
    status: record.status,
    last_processed_offset: record.lastProcessedOffset,
    checksum: record.checksum ?? null,
    pending_windows: record.pendingWindows,
    first_detected_at: record.firstDetectedAt,
    updated_at: record.updatedAt,
  } satisfies Record<string, unknown>;
}

function deserialize(row: SessionRow): SessionRecord {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    workspaceStorageHash: row.workspace_storage_hash as string,
    sourceSessionId: row.source_session_id as string,
    sessionTitle: (row.session_title as string | null) ?? undefined,
    initialLocation: row.initial_location as string,
    responderUsername: row.responder_username as string,
    path: row.path as string,
    schemaVersion: row.schema_version as string,
    requestCount: Number(row.request_count),
    responseKindCounts: JSON.parse(row.response_kind_counts as string),
    todoSnapshotCount: Number(row.todo_snapshot_count),
    toolNames: JSON.parse(row.tool_names as string),
    isImported: row.is_imported === 1,
    creationDate: Number(row.creation_date),
    lastMessageDate: Number(row.last_message_date),
    status: row.status as SessionStatus,
    lastProcessedOffset: Number(row.last_processed_offset),
    checksum: (row.checksum as string | null) ?? undefined,
    pendingWindows: Number(row.pending_windows),
    firstDetectedAt: Number(row.first_detected_at),
    updatedAt: Number(row.updated_at),
  } satisfies SessionRecord;
}
