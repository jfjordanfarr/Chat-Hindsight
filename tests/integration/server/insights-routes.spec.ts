import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  InsightRepository,
  type InsightRecord,
  loadWorkspaceConfig,
  openDatabase,
  registerInsightRoutes,
} from '@chat-hindsight/core';

interface TestInsightOptions extends Partial<Pick<InsightRecord, 'state' | 'severity' | 'workspaceId' | 'lastTriggeredAt'>> {
  id?: string;
  signature?: string;
}

describe('insights routes', () => {
  let workspaceRoot: string;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let workspaceId: string;
  let insightRepository: InsightRepository;
  const app = Fastify();

  beforeAll(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-insights-'));
    const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    workspaceId = config.workspaceId;
    db = await openDatabase({ workspaceRoot });
    insightRepository = new InsightRepository(db);
    registerInsightRoutes(app, { db, workspaceId });
    await app.ready();
  });

  beforeEach(() => {
    db.prepare('DELETE FROM insights').run();
  });

  afterAll(async () => {
    await app.close();
    db.close();
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it('lists insights and filters by state when requested', async () => {
    const first = seedInsight({ id: 'insight-new', state: 'new', lastTriggeredAt: Date.UTC(2025, 0, 1) });
    seedInsight({ id: 'insight-resolved', state: 'resolved', lastTriggeredAt: Date.UTC(2025, 0, 2) });
    seedInsight({ id: 'insight-other-workspace', workspaceId: 'other-workspace' });

    const listResponse = await app.inject({ method: 'GET', url: '/v1/insights' });
    expect(listResponse.statusCode).toBe(200);
    const listBody = listResponse.json() as { data: Array<{ id: string; state: string }> };
    expect(listBody.data.map((item) => item.id)).toEqual([
      'insight-resolved',
      'insight-new',
    ]);

    const filteredResponse = await app.inject({ method: 'GET', url: '/v1/insights?state=resolved' });
    expect(filteredResponse.statusCode).toBe(200);
    const filteredBody = filteredResponse.json() as { data: Array<{ id: string }> };
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0].id).toBe('insight-resolved');

    // ensure the `state` query parameter rejects invalid values
    const invalidResponse = await app.inject({ method: 'GET', url: '/v1/insights?state=unknown' });
    expect(invalidResponse.statusCode).toBe(400);
  });

  it('acknowledges an insight via the acknowledge route', async () => {
    const insight = seedInsight({ id: 'insight-to-ack' });

    const response = await app.inject({
      method: 'POST',
      url: `/v1/insights/${insight.id}/acknowledge`,
      payload: { state: 'acknowledged' },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { id: string; state: string; acknowledgedAt?: string };
    expect(body.state).toBe('acknowledged');
    expect(typeof body.acknowledgedAt).toBe('string');

    const updated = insightRepository.getById(insight.id);
    expect(updated?.state).toBe('acknowledged');
    expect(updated?.acknowledgedAt).toBeGreaterThan(0);
  });

  it('rejects unsupported acknowledge states', async () => {
    const insight = seedInsight({ id: 'insight-invalid-state' });
    const response = await app.inject({
      method: 'POST',
      url: `/v1/insights/${insight.id}/acknowledge`,
      payload: { state: 'new' },
    });
    expect(response.statusCode).toBe(400);
  });

  function seedInsight(options: TestInsightOptions = {}): InsightRecord {
    const record: InsightRecord = {
      id: options.id ?? `insight-${Math.random().toString(36).slice(2, 8)}`,
      workspaceId: options.workspaceId ?? workspaceId,
      type: 'repeatedFailure',
      signature: options.signature ?? `${options.id ?? Math.random().toString(36).slice(2, 8)}-signature`,
      state: options.state ?? 'new',
      severity: options.severity ?? 'warning',
      evidence: [
        {
          sessionId: 'session-1',
          requestId: 'request-1',
          turnIndex: 1,
          commandText: 'uv tool install commitizen',
          timestamp: Date.UTC(2025, 0, 1, 0, 0, 0),
        },
      ],
      recommendations: ['Stop repeating the failing command.'],
      lastTriggeredAt: options.lastTriggeredAt ?? Date.UTC(2025, 0, 1, 0, 0, 0),
      acknowledgedAt: undefined,
      resolvedAt: undefined,
    };
    insightRepository.upsert(record);
    return record;
  }
});
