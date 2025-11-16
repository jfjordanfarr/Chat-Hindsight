import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { SessionRepository, type SessionRecord, type SessionStatus } from '../../repositories/sessionRepository.js';

export interface SessionRoutesOptions {
  db: Database.Database;
}

const SESSION_STATUS_VALUES: SessionStatus[] = ['pending', 'ingesting', 'summarized', 'error'];

export function registerSessionRoutes(app: FastifyInstance, options: SessionRoutesOptions): void {
  const sessionRepository = new SessionRepository(options.db);
  const windowStmt = options.db.prepare(`
    SELECT id, session_id, view_id, window_start, window_end, summary_markdown, quotes, artifact_path, checksum
    FROM narrative_windows
    WHERE session_id = @sessionId
      AND (@viewId IS NULL OR view_id = @viewId)
    ORDER BY window_start ASC
  `);

  app.get('/v1/sessions', async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const limit = clampLimit(query.limit);
    if (limit === null) {
      reply.code(400).send({ error: 'Invalid limit parameter' });
      return;
    }

    const status = parseStatus(query.status);
    if (query.status !== undefined && !status) {
      reply.code(400).send({ error: 'Invalid status parameter' });
      return;
    }

    const sessions = sessionRepository.list({ status, limit });
    return {
      data: sessions.map(mapSession),
      nextCursor: null,
    };
  });

  app.get('/v1/sessions/:sessionId', async (request, reply) => {
    const params = request.params as { sessionId: string };
    const session = sessionRepository.getById(params.sessionId);
    if (!session) {
      reply.code(404).send({ error: 'Session not found' });
      return;
    }
    return mapSession(session);
  });

  app.get('/v1/sessions/:sessionId/windows', async (request, reply) => {
    const params = request.params as { sessionId: string };
    const query = request.query as { viewId?: string };
    const session = sessionRepository.getById(params.sessionId);
    if (!session) {
      reply.code(404).send({ error: 'Session not found' });
      return;
    }

    const rows = windowStmt.all({ sessionId: params.sessionId, viewId: query.viewId ?? null }) as WindowRow[];
    const data = rows.map(mapWindowRow);
    return { data };
  });
}

interface WindowRow {
  id: string;
  session_id: string;
  view_id: string;
  window_start: number;
  window_end: number;
  summary_markdown: string;
  quotes: string;
  artifact_path: string | null;
  checksum: string;
}

function mapSession(record: SessionRecord) {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    workspaceStorageHash: record.workspaceStorageHash,
    sourceSessionId: record.sourceSessionId,
    path: record.path,
    schemaVersion: record.schemaVersion,
    status: record.status,
    lastProcessedOffset: record.lastProcessedOffset,
    checksum: record.checksum,
    responder: record.responderUsername,
    initialLocation: record.initialLocation,
    sessionTitle: record.sessionTitle,
    updatedAt: toIso(record.updatedAt),
    pendingWindows: record.pendingWindows,
    creationDate: toIso(record.creationDate),
    lastMessageDate: toIso(record.lastMessageDate),
    requestCount: record.requestCount,
    responseKindCounts: record.responseKindCounts,
    todoSnapshotCount: record.todoSnapshotCount,
    toolNames: record.toolNames,
    isImported: record.isImported,
  };
}

function mapWindowRow(row: WindowRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    viewId: row.view_id,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    summary: row.summary_markdown,
    quotes: parseJson<WindowQuote[]>(row.quotes, []),
    checksum: row.checksum,
    artifactPath: row.artifact_path ?? undefined,
  };
}

interface WindowQuote {
  role: string;
  text: string;
  lineRange: number[];
}

function toIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function parseStatus(value: unknown): SessionStatus | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return undefined;
  return SESSION_STATUS_VALUES.includes(value as SessionStatus) ? (value as SessionStatus) : undefined;
}

function clampLimit(raw: unknown): number | null {
  if (raw === undefined) return 50;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < 1) return null;
  if (parsed > 200) return 200;
  return Math.floor(parsed);
}
