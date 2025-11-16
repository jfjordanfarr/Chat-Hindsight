import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import { parseCopilotSession, type ParseSessionResult } from './copilotSessionParser.js';
import { mirrorCopilotSession } from './fileMirror.js';
import { planNarrativeWindows, type NarrativeWindowPlan } from '../summary/windowPlanner.js';
import { writeSessionSummary } from '../summary/narrativeWriter.js';
import { SessionRepository } from '../repositories/sessionRepository.js';
import { ViewRepository, type ViewDefinitionRecord } from '../repositories/viewRepository.js';

export interface SessionIngestOptions {
  sessionPath: string;
  workspaceRoot: string;
  config: WorkspaceConfig;
  db: Database.Database;
}

export interface SessionIngestResult {
  sessionId: string;
  summaryPath?: string;
  windowCount: number;
}

export async function ingestCopilotSession(options: SessionIngestOptions): Promise<SessionIngestResult> {
  const { sessionPath, workspaceRoot, config, db } = options;
  await ensureSessionSummaryDestination(workspaceRoot, config);
  const fileStats = await stat(sessionPath);
  const parsed = await parseCopilotSession(sessionPath);
  await mirrorCopilotSession(
    sessionPath,
    { sessionId: parsed.sessionId, creationDate: parsed.creationDate, sourceSessionId: parsed.sessionId },
    { config, workspaceRoot }
  );

  const sessionRepository = new SessionRepository(db);
  const viewRepository = new ViewRepository(db);
  const now = Date.now();
  const workspaceSessionId = makeSessionId(config.workspaceId, parsed.sessionId);
  const existingSession = sessionRepository.getById(workspaceSessionId);
  const toolNames = collectToolNames(parsed.metrics);

  const plannedViews = config.views.map((viewConfig) => {
    const viewRecord = ensureViewDefinition(viewRepository, config.workspaceId, viewConfig);
    const plans = planNarrativeWindows(parsed.promptTurns, {
      sessionId: workspaceSessionId,
      viewId: viewRecord.id,
      focus: viewRecord.focus,
      windowRadius: viewRecord.windowRadius,
    });
    return { record: viewRecord, plans };
  });

  const canonicalWindows = plannedViews[0]?.plans ?? [];
  const summaryResult = await writeSessionSummary(
    {
      sessionId: parsed.sessionId,
      sessionTitle: parsed.sessionTitle,
      responderUsername: parsed.responderUsername,
      creationDate: parsed.creationDate,
      lastMessageDate: parsed.lastMessageDate,
      checksum: parsed.checksum,
      windows: canonicalWindows,
    },
    { config, workspaceRoot }
  );

  const transaction = db.transaction(() => {
    deleteExistingRows(db, workspaceSessionId);
    sessionRepository.upsert({
      id: workspaceSessionId,
      workspaceId: config.workspaceId,
      workspaceStorageHash: config.cache.workspaceStorageHash ?? 'unknown',
      sourceSessionId: parsed.sessionId,
      sessionTitle: parsed.sessionTitle,
      initialLocation: parsed.initialLocation,
      responderUsername: parsed.responderUsername,
      path: sessionPath,
      schemaVersion: parsed.schemaVersion,
      requestCount: parsed.metrics.length,
      responseKindCounts: parsed.responseKindCounts,
      todoSnapshotCount: parsed.todoSnapshotCount,
      toolNames,
      isImported: false,
      creationDate: parsed.creationDate,
      lastMessageDate: parsed.lastMessageDate,
      status: 'summarized',
      lastProcessedOffset: Number(fileStats.size),
      checksum: parsed.checksum,
      pendingWindows: 0,
      firstDetectedAt: existingSession?.firstDetectedAt ?? now,
      updatedAt: now,
    });
    insertPromptTurns(db, workspaceSessionId, parsed);
    insertRequestMetrics(db, workspaceSessionId, parsed, now);
    insertNarrativeWindows(db, plannedViews, summaryResult.relativePath, now);
  });

  transaction();

  return {
    sessionId: workspaceSessionId,
    summaryPath: summaryResult.relativePath,
    windowCount: canonicalWindows.length,
  };
}

function deleteExistingRows(db: Database.Database, sessionId: string) {
  db.prepare('DELETE FROM prompt_turns WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM request_metrics WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM narrative_windows WHERE session_id = ?').run(sessionId);
}

function insertPromptTurns(db: Database.Database, sessionId: string, parsed: ParseSessionResult) {
  const insert = db.prepare(`
    INSERT INTO prompt_turns (
      id,
      session_id,
      turn_index,
      role,
      text,
      tool_calls,
      git_context,
      message_part_kinds,
      variable_kinds,
      timestamp
    ) VALUES (
      @id,
      @session_id,
      @turn_index,
      @role,
      @text,
      @tool_calls,
      @git_context,
      @message_part_kinds,
      @variable_kinds,
      @timestamp
    )
  `);

  for (const turn of parsed.promptTurns) {
    insert.run({
      id: makePromptTurnId(sessionId, turn.turnIndex),
      session_id: sessionId,
      turn_index: turn.turnIndex,
      role: turn.role,
      text: turn.text,
      tool_calls: null,
      git_context: null,
      message_part_kinds: JSON.stringify(turn.messagePartKinds ?? []),
      variable_kinds: JSON.stringify(turn.variableKinds ?? []),
      timestamp: turn.timestamp,
    });
  }
}

function insertRequestMetrics(db: Database.Database, sessionId: string, parsed: ParseSessionResult, now: number) {
  const insert = db.prepare(`
    INSERT INTO request_metrics (
      id,
      session_id,
      request_id,
      turn_index,
      response_kind_counts,
      first_response_keys,
      message_part_keys,
      message_part_kinds,
      variable_kinds,
      tool_names,
      todo_snapshot_count,
      created_at
    ) VALUES (
      @id,
      @session_id,
      @request_id,
      @turn_index,
      @response_kind_counts,
      @first_response_keys,
      @message_part_keys,
      @message_part_kinds,
      @variable_kinds,
      @tool_names,
      @todo_snapshot_count,
      @created_at
    )
  `);

  for (const metric of parsed.metrics) {
    insert.run({
      id: makeMetricId(sessionId, metric.requestId),
      session_id: sessionId,
      request_id: metric.requestId,
      turn_index: metric.turnIndex,
      response_kind_counts: JSON.stringify(metric.responseKindCounts ?? {}),
      first_response_keys: JSON.stringify(metric.firstResponseKeys ?? {}),
      message_part_keys: JSON.stringify(metric.messagePartKeys ?? []),
      message_part_kinds: JSON.stringify(metric.messagePartKinds ?? []),
      variable_kinds: JSON.stringify(metric.variableKinds ?? []),
      tool_names: JSON.stringify(metric.toolNames ?? []),
      todo_snapshot_count: metric.todoSnapshotCount ?? 0,
      created_at: now,
    });
  }
}

function insertNarrativeWindows(
  db: Database.Database,
  plannedViews: Array<{ record: ViewDefinitionRecord; plans: NarrativeWindowPlan[] }>,
  sharedArtifactPath: string | undefined,
  now: number
) {
  const insert = db.prepare(`
    INSERT INTO narrative_windows (
      id,
      session_id,
      view_id,
      window_start,
      window_end,
      summary_markdown,
      quotes,
      artifact_path,
      checksum,
      created_at
    ) VALUES (
      @id,
      @session_id,
      @view_id,
      @window_start,
      @window_end,
      @summary_markdown,
      @quotes,
      @artifact_path,
      @checksum,
      @created_at
    )
  `);

  for (const viewPlan of plannedViews) {
    for (const plan of viewPlan.plans) {
      const checksum = hashWindow(plan.summaryMarkdown, plan.quotes);
      insert.run({
        id: plan.id,
        session_id: plan.sessionId,
        view_id: plan.viewId,
        window_start: plan.windowStart,
        window_end: plan.windowEnd,
        summary_markdown: plan.summaryMarkdown,
        quotes: JSON.stringify(plan.quotes),
        artifact_path: sharedArtifactPath ?? null,
        checksum,
        created_at: now,
      });
    }
  }
}

function ensureViewDefinition(
  viewRepository: ViewRepository,
  workspaceId: string,
  viewConfig: WorkspaceConfig['views'][number]
): ViewDefinitionRecord {
  const now = Date.now();
  const existing = viewRepository.getDefinition(viewConfig.id);
  const createdAt = existing?.createdAt ?? now;
  const record: ViewDefinitionRecord = {
    id: viewConfig.id,
    workspaceId,
    name: viewConfig.id,
    focus: viewConfig.focus,
    windowRadius: viewConfig.windowRadius,
    outputFormat: viewConfig.outputFormat,
    destination: viewConfig.destination,
    persist: viewConfig.persist,
    redactRules: [],
    createdAt,
    updatedAt: now,
  };

  viewRepository.upsertDefinition(record);
  return record;
}

function collectToolNames(metrics: ParseSessionResult['metrics']): string[] {
  const set = new Set<string>();
  for (const metric of metrics) {
    for (const name of metric.toolNames ?? []) {
      set.add(name);
    }
  }
  return [...set];
}

function makeSessionId(workspaceId: string, sourceSessionId: string): string {
  return createHash('sha1').update(`${workspaceId}:${sourceSessionId}`).digest('hex');
}

function makePromptTurnId(sessionId: string, turnIndex: number): string {
  return createHash('sha1').update(`${sessionId}:turn:${turnIndex}`).digest('hex');
}

function makeMetricId(sessionId: string, requestId: string): string {
  return createHash('sha1').update(`${sessionId}:request:${requestId}`).digest('hex');
}

function hashWindow(summaryMarkdown: string, quotes: NarrativeWindowPlan['quotes']) {
  return createHash('sha1').update(summaryMarkdown).update(JSON.stringify(quotes)).digest('hex');
}

async function ensureSessionSummaryDestination(workspaceRoot: string, config: WorkspaceConfig) {
  const persistence = config.persistence.sessionSummaries;
  if (!persistence.enabled) return;
  const destinationRoot = path.isAbsolute(persistence.destination)
    ? persistence.destination
    : path.join(workspaceRoot, persistence.destination);
  await mkdir(destinationRoot, { recursive: true });
}
