import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { RepeatedFailureDetector, type FailureEvent } from '@chat-hindsight/insight-engine';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import { SessionRepository } from '../repositories/sessionRepository.js';
import { RequestMetricsRepository } from '../repositories/requestMetricsRepository.js';
import { PromptTurnRepository } from '../repositories/promptTurnRepository.js';
import {
  InsightRepository,
  type InsightRecord,
  type InsightEvidence,
} from '../repositories/insightRepository.js';
import { deriveCommandSignature, detectFailureReasons } from '../telemetry/requestMetricsRecorder.js';

export interface EvaluateRepeatedFailureOptions {
  db: Database.Database;
  workspaceId: string;
  config: WorkspaceConfig;
}

export function evaluateRepeatedFailureInsights(options: EvaluateRepeatedFailureOptions): InsightRecord[] {
  const { db, workspaceId, config } = options;
  const sessionLimit = config.insights.repeatedFailure.windowSessions;
  const detector = new RepeatedFailureDetector({
    occurrenceThreshold: config.insights.repeatedFailure.occurrences,
    windowSessions: sessionLimit,
  });
  const sessionRepository = new SessionRepository(db);
  const sessions = sessionRepository.list({ workspaceId, limit: sessionLimit });
  if (sessions.length === 0) {
    return [];
  }
  const sessionIds = sessions.map((s) => s.id);
  const requestRepository = new RequestMetricsRepository(db);
  const promptRepository = new PromptTurnRepository(db);
  const insightRepository = new InsightRepository(db);

  const metrics = requestRepository.getBySessionIds(sessionIds);
  const promptTurns = promptRepository.getBySessionIds(sessionIds);
  const events = buildFailureEvents(metrics, promptTurns);
  const insights = detector.detect(events);
  const persisted = syncInsights(insightRepository, workspaceId, insights);
  return persisted;
}

function buildFailureEvents(
  metrics: ReturnType<RequestMetricsRepository['getBySessionIds']>,
  promptTurns: ReturnType<PromptTurnRepository['getBySessionIds']>
): FailureEvent[] {
  const turnsBySession = new Map<string, Map<number, { role: string; text: string; timestamp: number }>>();
  for (const turn of promptTurns) {
    const perSession = turnsBySession.get(turn.sessionId) ?? new Map<number, { role: string; text: string; timestamp: number }>();
    perSession.set(turn.turnIndex, { role: turn.role, text: turn.text, timestamp: turn.timestamp });
    turnsBySession.set(turn.sessionId, perSession);
  }

  const events: FailureEvent[] = [];
  for (const metric of metrics) {
    const perSession = turnsBySession.get(metric.sessionId);
    if (!perSession) continue;
    const userTurn = perSession.get(metric.turnIndex);
    if (!userTurn) continue;
    const copilotTurn = perSession.get(metric.turnIndex + 1);
    const commandText = (userTurn.text ?? '').trim();
    const commandSignature = deriveCommandSignature(commandText);
    if (!commandSignature) continue;
    const responseText = copilotTurn?.text ?? '';
    const reasons = detectFailureReasons(metric.responseKindCounts, responseText);
    if (reasons.length === 0) continue;

    events.push({
      sessionId: metric.sessionId,
      requestId: metric.requestId,
      turnIndex: metric.turnIndex,
      commandText,
      commandSignature,
      timestamp: userTurn.timestamp,
      reasons,
    });
  }
  return events;
}

function syncInsights(
  repository: InsightRepository,
  workspaceId: string,
  candidates: ReturnType<RepeatedFailureDetector['detect']>
): InsightRecord[] {
  const now = Date.now();
  const persisted: InsightRecord[] = [];
  const previous = repository
    .listByWorkspace(workspaceId)
    .filter((record) => record.type === 'repeatedFailure');
  const previousBySignature = new Map(previous.map((record) => [record.signature, record] as const));

  for (const candidate of candidates) {
    const id = buildInsightId(workspaceId, candidate.signature);
    const evidence: InsightEvidence[] = candidate.occurrences.map((occurrence) => ({
      sessionId: occurrence.sessionId,
      requestId: occurrence.requestId,
      turnIndex: occurrence.turnIndex,
      commandText: occurrence.commandText,
      timestamp: occurrence.timestamp,
    }));
    const existing = previousBySignature.get(candidate.signature);
    const record: InsightRecord = {
      id,
      workspaceId,
      type: 'repeatedFailure',
      signature: candidate.signature,
      state: 'new',
      severity: candidate.severity,
      evidence,
      recommendations: [
        `Stop repeating the failing command "${candidate.commandText}" and inspect prior attempts.`,
      ],
      lastTriggeredAt: candidate.occurrences.at(-1)?.timestamp ?? now,
      acknowledgedAt: existing?.acknowledgedAt,
      resolvedAt: undefined,
    };
    repository.upsert(record);
    persisted.push(record);
    previousBySignature.delete(candidate.signature);
  }

  // Resolve stale insights whose signatures are no longer active
  for (const prior of previousBySignature.values()) {
    if (prior.state === 'resolved') continue;
    repository.updateState(prior.id, 'resolved', { resolvedAt: now });
  }

  return persisted;
}

function buildInsightId(workspaceId: string, signature: string): string {
  return createHash('sha1').update(`${workspaceId}:insight:repeatedFailure:${signature}`).digest('hex');
}
