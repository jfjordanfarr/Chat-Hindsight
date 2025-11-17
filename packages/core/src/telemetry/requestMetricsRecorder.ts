import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { ParsedPromptTurn, ParsedRequestMetric } from '../types/copilot.js';

export interface RecordRequestMetricsOptions {
  db: Database.Database;
  sessionId: string;
  metrics: ParsedRequestMetric[];
  promptTurns: ParsedPromptTurn[];
  defaultTimestamp: number;
}

export interface RequestTelemetryEvent {
  id: string;
  sessionId: string;
  requestId: string;
  turnIndex: number;
  commandText: string;
  commandSignature: string;
  responseText: string;
  responseKindCounts: Record<string, number>;
  occurredAt: number;
  failureReasons: string[];
}

export function recordRequestMetrics(options: RecordRequestMetricsOptions): RequestTelemetryEvent[] {
  const { db, sessionId, metrics, promptTurns, defaultTimestamp } = options;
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

  const turnIndexMap = new Map<number, ParsedPromptTurn>();
  for (const turn of promptTurns) {
    turnIndexMap.set(turn.turnIndex, turn);
  }

  const events: RequestTelemetryEvent[] = [];
  for (const metric of metrics) {
    const metricId = makeMetricId(sessionId, metric.requestId);
    const userTurn = turnIndexMap.get(metric.turnIndex);
    const copilotTurn = turnIndexMap.get(metric.turnIndex + 1);
    const commandText = (userTurn?.text ?? '').trim();
    const responseText = (copilotTurn?.text ?? '').trim();
    const occurredAt = userTurn?.timestamp ?? defaultTimestamp;

    insert.run({
      id: metricId,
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
      created_at: occurredAt,
    });

    events.push({
      id: metricId,
      sessionId,
      requestId: metric.requestId,
      turnIndex: metric.turnIndex,
      commandText,
      commandSignature: deriveCommandSignature(commandText),
      responseText,
      responseKindCounts: metric.responseKindCounts ?? {},
      occurredAt,
      failureReasons: detectFailureReasons(metric.responseKindCounts, responseText),
    });
  }

  return events;
}

export function deriveCommandSignature(commandText: string): string {
  const extracted = extractCommand(commandText);
  return extracted.replace(/\s+/g, ' ').trim().toLowerCase();
}

function extractCommand(commandText: string): string {
  if (!commandText) return '';
  const fenced = commandText.match(/```[\s\S]*?```/);
  if (fenced) {
    const lines = fenced[0]
      .replace(/```[a-zA-Z0-9-]*\n?/, '')
      .replace(/```$/, '')
      .trim()
      .split(/\r?\n/);
    if (lines[0]) {
      return lines[0];
    }
  }
  const inline = commandText.match(/`([^`]+)`/);
  if (inline) {
    return inline[1];
  }
  const colonIndex = commandText.indexOf(':');
  if (colonIndex >= 0 && colonIndex < commandText.length - 1) {
    return commandText.slice(colonIndex + 1);
  }
  return commandText;
}

export function detectFailureReasons(
  responseKindCounts: Record<string, number> | undefined,
  responseText: string
): string[] {
  const reasons: string[] = [];
  if ((responseKindCounts?.undoStop ?? 0) > 0) {
    reasons.push('undoStop');
  }
  if ((responseKindCounts?.toolInvocationSerialized ?? 0) > 0) {
    reasons.push('toolInvocation');
  }
  if (/\b(error|failed|unable|denied|timeout)\b/i.test(responseText)) {
    reasons.push('responseText');
  }
  return reasons;
}

export function makeMetricId(sessionId: string, requestId: string): string {
  return createHash('sha1').update(`${sessionId}:request:${requestId}`).digest('hex');
}
