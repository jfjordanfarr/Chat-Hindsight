import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { WorkspaceConfig } from '../../config/workspaceConfig.js';
import { SessionRepository } from '../../repositories/sessionRepository.js';
import type { ViewDefinitionRecord, ViewFocus, ViewOutputFormat } from '../../repositories/viewRepository.js';
import { ViewDefinitionStore, type UpsertViewDefinitionInput } from '../../views/viewDefinitionStore.js';
import { materializeView, type MaterializeViewResult } from '../../views/materializeView.js';

export interface ViewRoutesOptions {
  db: Database.Database;
  workspaceId: string;
  workspaceRoot: string;
  config: WorkspaceConfig;
  clock?: () => number;
}

interface MaterializeRequestBody {
  sessionIds?: unknown;
  dateRange?: {
    start?: unknown;
    end?: unknown;
  };
  force?: unknown;
}

export function registerViewRoutes(app: FastifyInstance, options: ViewRoutesOptions): void {
  const clock = options.clock ?? Date.now;
  const store = new ViewDefinitionStore({
    db: options.db,
    workspaceId: options.workspaceId,
    workspaceRoot: options.workspaceRoot,
    config: options.config,
    clock,
  });
  const sessionRepository = new SessionRepository(options.db);
  const sessionsByDateStmt = options.db.prepare(
    `SELECT id FROM sessions WHERE workspace_id = @workspaceId AND creation_date BETWEEN @start AND @end ORDER BY creation_date ASC`
  );

  store.syncFromConfig(options.config.views);

  app.get('/v1/views', async () => {
    const records = store.list();
    return { data: records.map(mapViewDefinition) };
  });

  app.post('/v1/views', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const parsed = parseViewDefinitionPayload(body);
    if (!parsed.success) {
      reply.code(400).send({ error: parsed.error });
      return;
    }

    try {
      const record = store.upsert(parsed.value);
      return mapViewDefinition(record);
    } catch (error) {
      reply.code(400).send({ error: (error as Error).message });
    }
  });

  app.post('/v1/views/:viewId/materialize', async (request, reply) => {
    const params = request.params as { viewId: string };
    const body = (request.body ?? {}) as MaterializeRequestBody;

    const sessionIdResult = readSessionIds(body.sessionIds);
    if (sessionIdResult.error) {
      reply.code(400).send({ error: sessionIdResult.error });
      return;
    }
    let sessionIds = sessionIdResult.values;

    if (sessionIds && sessionIds.length > 0) {
      for (const sessionId of sessionIds) {
        const record = sessionRepository.getById(sessionId);
        if (!record || record.workspaceId !== options.workspaceId) {
          reply.code(404).send({ error: `Session ${sessionId} was not found for this workspace.` });
          return;
        }
      }
    } else if (body.dateRange) {
      const range = resolveDateRange(body.dateRange);
      if (!range) {
        reply.code(400).send({ error: 'dateRange.start and dateRange.end must be YYYY-MM-DD strings.' });
        return;
      }
      sessionIds = fetchSessionIdsInRange(sessionsByDateStmt, options.workspaceId, range);
    }

    try {
      const result = await materializeView({
        db: options.db,
        workspaceRoot: options.workspaceRoot,
        config: options.config,
        viewId: params.viewId,
        sessionIds,
        clock,
      });
      return mapMaterializeResult(result);
    } catch (error) {
      const message = (error as Error).message;
      if (message.includes('does not exist')) {
        reply.code(404).send({ error: message });
        return;
      }
      reply.code(500).send({ error: message });
    }
  });
}

function mapViewDefinition(record: ViewDefinitionRecord) {
  return {
    id: record.id,
    name: record.name,
    focus: record.focus,
    windowRadius: record.windowRadius,
    outputFormat: record.outputFormat,
    destination: record.destination,
    persist: record.persist,
    redactRules: record.redactRules,
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
  };
}

function mapMaterializeResult(result: MaterializeViewResult) {
  return {
    viewId: result.viewId,
    sessionCount: result.sessionCount,
    windowCount: result.windowCount,
    checksum: result.checksum,
    persisted: result.persisted,
    artifactPath: result.artifactPath,
    absolutePath: result.absolutePath,
    content: result.content,
  };
}

function readSessionIds(raw: unknown): { values?: string[]; error?: string } {
  if (raw === undefined) {
    return { values: undefined };
  }
  if (!Array.isArray(raw)) {
    return { error: 'sessionIds must be an array of strings.' };
  }
  const values = raw
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return { values };
}

function resolveDateRange(range: MaterializeRequestBody['dateRange']): { start: number; end: number } | undefined {
  if (!range || typeof range.start !== 'string') {
    return undefined;
  }
  const startMs = parseDateOnly(range.start);
  const endValue = typeof range.end === 'string' ? range.end : range.start;
  const endMs = parseDateOnly(endValue);
  if (startMs === null || endMs === null) {
    return undefined;
  }
  if (endMs < startMs) {
    return undefined;
  }
  const endInclusive = endMs + 86_400_000 - 1;
  return { start: startMs, end: endInclusive };
}

function fetchSessionIdsInRange(stmt: Database.Statement, workspaceId: string, range: { start: number; end: number }): string[] {
  const rows = stmt.all({ workspaceId, start: range.start, end: range.end }) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

function parseDateOnly(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(day));
}

function toIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

type ParsedViewDefinitionPayload =
  | { success: true; value: UpsertViewDefinitionInput }
  | { success: false; error: string };

function parseViewDefinitionPayload(body: Record<string, unknown>): ParsedViewDefinitionPayload {
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    return { success: false, error: 'name is required and must be a string.' };
  }
  if (!isViewFocus(body.focus)) {
    return { success: false, error: 'focus must be one of instructions|alerts|chronology|research.' };
  }
  const focus = body.focus as ViewFocus;

  const windowRadius = body.windowRadius === undefined ? undefined : Number(body.windowRadius);
  if (windowRadius !== undefined && (!Number.isInteger(windowRadius) || windowRadius < 0)) {
    return { success: false, error: 'windowRadius must be a non-negative integer.' };
  }

  let outputFormat: ViewOutputFormat | undefined;
  if (body.outputFormat === undefined) {
    outputFormat = undefined;
  } else if (isViewOutput(body.outputFormat)) {
    outputFormat = body.outputFormat;
  } else {
    return { success: false, error: 'outputFormat must be markdown or json.' };
  }

  if (body.destination !== undefined && typeof body.destination !== 'string') {
    return { success: false, error: 'destination must be a string when provided.' };
  }

  if (body.persist !== undefined && typeof body.persist !== 'boolean') {
    return { success: false, error: 'persist must be a boolean when provided.' };
  }

  let redactRules: string[] | undefined;
  if (body.redactRules !== undefined) {
    if (!Array.isArray(body.redactRules) || body.redactRules.some((entry) => typeof entry !== 'string')) {
      return { success: false, error: 'redactRules must be an array of strings.' };
    }
    redactRules = body.redactRules as string[];
  }

  const value: UpsertViewDefinitionInput = {
    id: typeof body.id === 'string' && body.id.trim().length > 0 ? body.id : undefined,
    name: body.name.trim(),
    focus,
    windowRadius: windowRadius ?? 1,
    outputFormat: outputFormat ?? 'markdown',
    destination: typeof body.destination === 'string' ? body.destination : undefined,
    persist: body.persist as boolean | undefined,
    redactRules,
  };

  return { success: true, value };
}

function isViewFocus(value: unknown): value is ViewFocus {
  return value === 'instructions' || value === 'alerts' || value === 'chronology' || value === 'research';
}

function isViewOutput(value: unknown): value is ViewOutputFormat {
  return value === 'markdown' || value === 'json';
}
