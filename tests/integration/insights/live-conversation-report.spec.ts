import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDatabase, ingestCopilotSession, openDatabase, generateLiveConversationReport } from '@chat-hindsight/core';
import { createTestWorkspaceConfig } from '../../support/testWorkspaceConfig.js';

const fixturesDir = path.resolve('tests/fixtures/copilot-sessions');

describe('live conversation report', () => {
  let workspaceRoot: string;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let config: ReturnType<typeof createTestWorkspaceConfig>;
  const sessionIds = new Map<string, string>();

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'chat-hindsight-report-'));
    config = createTestWorkspaceConfig(workspaceRoot);
    db = await openDatabase({ workspaceRoot });
    sessionIds.clear();
  });

  afterEach(async () => {
    await closeDatabase(db);
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  async function ingestFixture(fixtureFileName: string, alias: string) {
    const sessionPath = path.join(fixturesDir, fixtureFileName);
    const result = await ingestCopilotSession({ sessionPath, workspaceRoot, config, db });
    sessionIds.set(alias, result.sessionId);
  }

  it('summarizes recent failures with markdown output', async () => {
    const sessionPath = path.join(fixturesDir, 'session-replay-fail-1.json');
    await ingestCopilotSession({ sessionPath, workspaceRoot, config, db });

    const report = generateLiveConversationReport({
      db,
      workspaceId: config.workspaceId,
      sessionLimit: 3,
      latestFailureLimit: 2,
    });

    expect(report.summary.totalSessions).toBe(1);
    expect(report.summary.totalAttempts).toBe(2);
    expect(report.summary.totalFailures).toBe(2);
    expect(report.summary.topFailingCommands[0]?.signature).toBe('uv pip install speckit');
    expect(report.summary.latestFailures).toHaveLength(2);
    expect(report.markdown).toContain('uv pip install speckit');
    expect(report.sessions[0]?.latestFailures.length).toBeGreaterThan(0);

    const failureMetric = db
      .prepare(
        `SELECT failure_reasons, terminal_failure_count FROM request_metrics WHERE terminal_failure_count > 0 ORDER BY created_at LIMIT 1`
      )
      .get() as { failure_reasons: string; terminal_failure_count: number } | undefined;
    expect(failureMetric).toBeDefined();
    const failureReasons = JSON.parse(failureMetric?.failure_reasons ?? '[]');
    expect(failureMetric?.terminal_failure_count ?? 0).toBeGreaterThan(0);
    expect(failureReasons).toContain('terminalOutput');
    expect(failureReasons).toContain('terminal:exitCode(1)');
  });

  it('counts commands emitted from cd-prefixed tool invocations', async () => {
    const sessionPath = path.join(fixturesDir, 'session-replay-cd-prefix.json');
    await ingestCopilotSession({ sessionPath, workspaceRoot, config, db });

    const report = generateLiveConversationReport({
      db,
      workspaceId: config.workspaceId,
      sessionLimit: 1,
    });

    expect(report.summary.totalSessions).toBe(1);
    expect(report.summary.totalAttempts).toBe(2);
    expect(report.summary.totalFailures).toBe(0);
    expect(report.sessions[0]?.commandAttempts).toBe(2);
    expect(report.sessions[0]?.commandFailures).toBe(0);
    expect(report.sessions[0]?.topFailingCommands).toHaveLength(0);

    const successMetric = db
      .prepare(
        `SELECT failure_reasons, terminal_failure_count, terminal_success_count FROM request_metrics ORDER BY created_at LIMIT 1`
      )
      .get() as { failure_reasons: string; terminal_failure_count: number; terminal_success_count: number } | undefined;
    expect(successMetric).toBeDefined();
    expect(JSON.parse(successMetric?.failure_reasons ?? '[]')).toHaveLength(0);
    expect(successMetric?.terminal_failure_count ?? -1).toBe(0);
    expect(successMetric?.terminal_success_count ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('propagates telemetry failure reasons from diverse terminal scenarios', async () => {
    const scenarios = [
      {
        file: 'session-tsc-build-errors.json',
        alias: 'tsc-build-errors',
        summaryReason: 'terminal:error',
        sessionReason: 'terminal:manualInterrupt',
      },
      {
        file: 'session-powershell-missing-file.json',
        alias: 'powershell-missing-file',
        summaryReason: 'terminal:missingFile',
        sessionReason: 'terminal:missingFile',
      },
      {
        file: 'session-sqlite-error.json',
        alias: 'sqlite-error',
        summaryReason: 'terminal:exception',
        sessionReason: 'terminal:error',
      },
    ] as const;

    for (const scenario of scenarios) {
      await ingestFixture(scenario.file, scenario.alias);
    }

    const report = generateLiveConversationReport({
      db,
      workspaceId: config.workspaceId,
      sessionLimit: 10,
      latestFailureLimit: 10,
    });

    expect(report.summary.totalSessions).toBe(scenarios.length);
    expect(report.summary.totalFailures).toBeGreaterThanOrEqual(scenarios.length);

    const summaryReasons = report.summary.latestFailures.flatMap((event) => event.reasons);
    for (const scenario of scenarios) {
      const sessionId = sessionIds.get(scenario.alias);
      expect(sessionId).toBeDefined();
      const sessionStats = report.sessions.find((session) => session.sessionId === sessionId);
      expect(sessionStats).toBeDefined();
      expect(sessionStats?.commandFailures ?? 0).toBeGreaterThan(0);
      const sessionReasons = sessionStats?.latestFailures.flatMap((failure) => failure.reasons) ?? [];
      const hasReason = sessionReasons.includes(scenario.sessionReason);
      expect(hasReason).toBe(true);
      expect(summaryReasons).toContain(scenario.summaryReason);
    }
  });
});
