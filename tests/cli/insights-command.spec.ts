import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insightsCommand } from '@chat-hindsight/cli/commands/insights.js';
import { InsightRepository, openDatabase, type InsightRecord } from '@chat-hindsight/core';

describe('insightsCommand', () => {
  let workspaceRoot: string;
  let repository: InsightRepository;
  let db: Awaited<ReturnType<typeof openDatabase>>;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-cli-'));
    db = await openDatabase({ workspaceRoot });
    repository = new InsightRepository(db);
  });

  afterEach(async () => {
    db.close();
    await rm(workspaceRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
    process.exitCode = 0;
  });

  it('lists insights to stdout', async () => {
    seedInsight({ id: 'cli-insight', state: 'new' });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await insightsCommand(['list'], { workspaceRoot });

    expect(logSpy.mock.calls.some(([message]) => typeof message === 'string' && message.includes('cli-insight'))).toBe(true);
  });

  it('acknowledges an insight when requested', async () => {
    const record = seedInsight({ id: 'cli-ack' });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await insightsCommand(['ack', record.id], { workspaceRoot });

    const updated = repository.getById(record.id);
    expect(updated?.state).toBe('acknowledged');
    expect(logSpy).toHaveBeenCalledWith(`Insight ${record.id} marked as acknowledged.`);
  });

  function seedInsight(partial: Partial<InsightRecord>): InsightRecord {
    const record: InsightRecord = {
      id: partial.id ?? 'insight-cli',
      workspaceId: partial.workspaceId ?? 'chat-hindsight-dev',
      type: partial.type ?? 'repeatedFailure',
      signature: partial.signature ?? `${partial.id ?? 'cli'}-signature`,
      state: partial.state ?? 'new',
      severity: partial.severity ?? 'warning',
      evidence: [
        {
          sessionId: 'session-cli',
          requestId: 'request-cli',
          turnIndex: 1,
          commandText: 'uv tool install commitizen',
          timestamp: Date.now(),
        },
      ],
      recommendations: ['review failures'],
      lastTriggeredAt: Date.now(),
      acknowledgedAt: undefined,
      resolvedAt: undefined,
    };
    repository.upsert(record);
    return record;
  }
});
