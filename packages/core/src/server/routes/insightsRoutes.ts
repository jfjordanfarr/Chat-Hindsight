import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  InsightRepository,
  type InsightEvidence,
  type InsightRecord,
  type InsightState,
} from '../../repositories/insightRepository.js';

export interface InsightRoutesOptions {
  db: Database.Database;
  workspaceId: string;
  clock?: () => number;
}

const INSIGHT_STATES: InsightState[] = ['new', 'acknowledged', 'resolved'];
const ACKNOWLEDGE_STATES: InsightState[] = ['acknowledged', 'resolved'];

export function registerInsightRoutes(app: FastifyInstance, options: InsightRoutesOptions): void {
  const repository = new InsightRepository(options.db);
  const clock = options.clock ?? Date.now;

  app.get('/v1/insights', async (request, reply) => {
    const query = request.query as { state?: string };
    const state = parseState(query.state);
    if (query.state !== undefined && !state) {
      reply.code(400).send({ error: 'Invalid state parameter' });
      return;
    }

    const records = repository.listByWorkspace(options.workspaceId);
    const filtered = state ? records.filter((record) => record.state === state) : records;
    return { data: filtered.map(mapInsightRecord) };
  });

  app.post('/v1/insights/:insightId/acknowledge', async (request, reply) => {
    const params = request.params as { insightId: string };
    const body = (request.body ?? {}) as { state?: string; note?: string };
    const nextState = parseAcknowledgeState(body.state);
    if (!nextState) {
      reply.code(400).send({ error: 'state must be acknowledged or resolved' });
      return;
    }

    const record = repository.getById(params.insightId);
    if (!record || record.workspaceId !== options.workspaceId) {
      reply.code(404).send({ error: 'Insight not found' });
      return;
    }

    const timestamp = clock();
    const timestamps =
      nextState === 'acknowledged'
        ? { acknowledgedAt: timestamp, resolvedAt: undefined }
        : { acknowledgedAt: record.acknowledgedAt ?? timestamp, resolvedAt: timestamp };
    repository.updateState(record.id, nextState, timestamps);
    const updated = repository.getById(record.id) ?? record;
    return mapInsightRecord(updated);
  });
}

function parseState(value: unknown): InsightState | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return undefined;
  return INSIGHT_STATES.includes(value as InsightState) ? (value as InsightState) : undefined;
}

function parseAcknowledgeState(value: unknown): InsightState | undefined {
  if (typeof value !== 'string') return undefined;
  return ACKNOWLEDGE_STATES.includes(value as InsightState) ? (value as InsightState) : undefined;
}

function mapInsightRecord(record: InsightRecord) {
  return {
    id: record.id,
    type: mapInsightType(record.type),
    state: record.state,
    severity: record.severity,
    signature: record.signature,
    evidence: record.evidence.map(mapEvidence),
    recommendations: record.recommendations,
    lastTriggeredAt: toIso(record.lastTriggeredAt),
    acknowledgedAt: record.acknowledgedAt ? toIso(record.acknowledgedAt) : undefined,
    resolvedAt: record.resolvedAt ? toIso(record.resolvedAt) : undefined,
  };
}

function mapEvidence(entry: InsightEvidence) {
  return {
    sessionId: entry.sessionId,
    requestId: entry.requestId,
    turnIndex: entry.turnIndex,
    commandText: entry.commandText,
    timestamp: toIso(entry.timestamp),
  };
}

const insightTypeMap: Record<string, string> = {
  repeatedFailure: 'repeated-command-failure',
  missingClarification: 'missing-clarification',
  schemaRegression: 'schema-regression',
};

function mapInsightType(type: string): string {
  return insightTypeMap[type] ?? type;
}

function toIso(value: number): string {
  return new Date(value).toISOString();
}
