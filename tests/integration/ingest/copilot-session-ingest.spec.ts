import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, closeDatabase } from '@chat-hindsight/core';
import { SessionRepository } from '@chat-hindsight/core/repositories/sessionRepository';
import { RequestMetricsRepository } from '@chat-hindsight/core/repositories/requestMetricsRepository';
import { ingestCopilotSession } from '@chat-hindsight/core/ingest/sessionIngestor';
import { createTestWorkspaceConfig } from '../../support/testWorkspaceConfig.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures/copilot-sessions/', import.meta.url));

describe('Copilot session ingest pipeline', () => {
  let workspaceRoot: string;
  let config: ReturnType<typeof createTestWorkspaceConfig>;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let sessionRepository: SessionRepository;
  let requestMetricsRepository: RequestMetricsRepository;
  const sessionIds = new Map<string, string>();

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'chat-hindsight-ingest-'));
    config = createTestWorkspaceConfig(workspaceRoot);
    db = await openDatabase({ workspaceRoot });
    sessionRepository = new SessionRepository(db);
    requestMetricsRepository = new RequestMetricsRepository(db);
    sessionIds.clear();
  });

  afterEach(async () => {
    await closeDatabase(db);
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  async function ingestFixture(fixtureFileName: string, alias: string) {
    const sessionPath = path.join(fixturesDir, fixtureFileName);
    const result = await ingestCopilotSession({
      sessionPath,
      workspaceRoot,
      config,
      db,
    });
    sessionIds.set(alias, result.sessionId);
  }

  function resolveSessionId(alias: string): string {
    const sessionId = sessionIds.get(alias);
    if (!sessionId) {
      throw new Error(`Unknown session alias: ${alias}`);
    }
    return sessionId;
  }

  function getMetric(sessionId: string, requestId: string) {
    const metrics = requestMetricsRepository.getBySessionIds([resolveSessionId(sessionId)]);
    return metrics.find((metric) => metric.requestId === requestId);
  }

  it('ingests multiple sessions and remains idempotent on reruns', async () => {
    const sessionPaths = ['session-alpha.json', 'session-beta.json'].map((name) => path.join(fixturesDir, name));

    const ingestResults = [];
    for (const sessionPath of sessionPaths) {
      const result = await ingestCopilotSession({
        sessionPath,
        workspaceRoot,
        config,
        db,
      });
      ingestResults.push(result);
    }

    const records = sessionRepository.list();
    expect(records).toHaveLength(2);

    const alphaSummaryPath = ingestResults[0]?.summaryPath ?? '';
    expect(alphaSummaryPath.replace(/\\/g, '/')).toBe('summaries/2024-11-16T174100000Z_session-alpha.SUMMARY.md');
    const alphaSummary = await readFile(path.join(workspaceRoot, alphaSummaryPath), 'utf8');
    expect(alphaSummary).toContain('Create a hello world function');

    const narrativeCount = db.prepare('SELECT COUNT(*) as count FROM narrative_windows').get() as { count: number };
    expect(narrativeCount.count).toBeGreaterThan(0);

    const metricsCount = db.prepare('SELECT COUNT(*) as count FROM request_metrics').get() as { count: number };
    expect(metricsCount.count).toBeGreaterThan(0);

    const sampleMetric = db
      .prepare(
        `SELECT failure_reasons, terminal_invocations, undo_stop_count, terminal_failure_count, terminal_success_count FROM request_metrics ORDER BY created_at LIMIT 1`
      )
      .get() as {
        failure_reasons: string;
        terminal_invocations: string;
        undo_stop_count: number;
        terminal_failure_count: number;
        terminal_success_count: number;
      };
    const failureReasons = JSON.parse(sampleMetric.failure_reasons ?? '[]');
    const terminalInvocations = JSON.parse(sampleMetric.terminal_invocations ?? '[]');
    expect(Array.isArray(failureReasons)).toBe(true);
    expect(Array.isArray(terminalInvocations)).toBe(true);
    expect(typeof sampleMetric.undo_stop_count).toBe('number');
    expect(typeof sampleMetric.terminal_failure_count).toBe('number');
    expect(typeof sampleMetric.terminal_success_count).toBe('number');
    if (terminalInvocations.length > 0) {
      expect(terminalInvocations[0]).toHaveProperty('exitCode');
    }

    // Rerun ingestion for the first session and verify counts remain stable (resume behavior)
    await ingestCopilotSession({
      sessionPath: sessionPaths[0],
      workspaceRoot,
      config,
      db,
    });

    const rerunRecords = sessionRepository.list();
    expect(rerunRecords).toHaveLength(2);
    const rerunMetricsCount = db.prepare('SELECT COUNT(*) as count FROM request_metrics').get() as { count: number };
    expect(rerunMetricsCount.count).toEqual(metricsCount.count);
    const rerunWindowsCount = db.prepare('SELECT COUNT(*) as count FROM narrative_windows').get() as { count: number };
    expect(rerunWindowsCount.count).toEqual(narrativeCount.count);
  });

  it('preserves success classification for git history lookups despite ^C preambles', async () => {
    await ingestFixture('session-manual-interrupt.json', 'session-manual-interrupt');

    const metric = getMetric('session-manual-interrupt', 'request_5f4e1577-8d98-4938-b06c-833f56c4b87b');
    expect(metric).toBeDefined();
    expect(metric?.terminalFailureCount ?? 0).toBe(0);
    expect(metric?.terminalSuccessCount ?? 0).toBeGreaterThan(0);
    expect(metric?.failureReasons ?? []).toHaveLength(0);

    const invocation = metric?.terminalInvocations.find((item) =>
      item.commandLineOriginal?.includes('git show --stat bd23aa6')
    );
    expect(invocation?.status).toBe('succeeded');
    expect(invocation?.failureSignals ?? []).toHaveLength(0);
  });

  it('detects PowerShell missing file parser errors', async () => {
    await ingestFixture('session-powershell-missing-file.json', 'session-powershell-missing-file');

    const metric = getMetric('session-powershell-missing-file', 'request_40017715-5968-4377-8a9b-689ae7b4b2cd');
    expect(metric).toBeDefined();
    expect(metric?.terminalFailureCount ?? 0).toBeGreaterThan(0);
    expect(metric?.undoStopCount ?? 0).toBeGreaterThan(0);
    expect(metric?.failureReasons).toEqual(expect.arrayContaining(['terminalOutput', 'terminal:missingFile']));

    const failureSignals = metric?.terminalInvocations.flatMap((invocation) => invocation.failureSignals) ?? [];
    expect(failureSignals).toContain('missingFile');
    expect(failureSignals).toContain('parserError');
  });

  it('handles HTML-formatted vitest regressions and recoveries', async () => {
    await ingestFixture('session-vitest-html-dual.json', 'session-vitest-html-dual');

    const setupMetric = getMetric('session-vitest-html-dual', 'request_be4a6661-2e4a-4782-9f7f-253a402114f9');
    const failureMetric = getMetric('session-vitest-html-dual', 'request_cebc49ad-33f8-4089-bb92-4af0c349c576');

    expect(setupMetric).toBeDefined();
    expect(failureMetric).toBeDefined();

    expect(setupMetric?.terminalFailureCount ?? 0).toBe(0);
    expect(setupMetric?.failureReasons ?? []).toContain('undoStop');
    expect(
      setupMetric?.terminalInvocations.some(
        (invocation) => invocation.outputFormat === 'html' && invocation.status === 'succeeded'
      )
    ).toBe(true);

    expect(failureMetric?.terminalFailureCount ?? 0).toBeGreaterThan(0);
    expect(failureMetric?.terminalSuccessCount ?? 0).toBeGreaterThan(0);
    expect(failureMetric?.failureReasons).toEqual(expect.arrayContaining(['terminalOutput', 'terminal:error']));
    expect(
      failureMetric?.terminalInvocations.some((invocation) => invocation.outputFormat === 'html' && invocation.status === 'failed')
    ).toBe(true);

    const failureSignals = failureMetric?.terminalInvocations.flatMap((invocation) => invocation.failureSignals) ?? [];
    expect(failureSignals).toContain('error');
    expect(failureSignals.length).toBeGreaterThan(0);
  });

  it('records manual interrupts and test-run failures for long-running extension tests', async () => {
    await ingestFixture('session-tsc-build-errors.json', 'session-tsc-build-errors');

    const metric = getMetric('session-tsc-build-errors', 'request_791ca0ea-3f32-4148-bd36-f4b64725c660');
    expect(metric).toBeDefined();
    expect(metric?.terminalFailureCount ?? 0).toBeGreaterThan(0);
    expect(metric?.failureReasons).toEqual(
      expect.arrayContaining(['terminalOutput', 'terminal:testRunFailed', 'terminal:error', 'terminal:manualInterrupt'])
    );

    const signals = metric?.terminalInvocations.flatMap((invocation) => invocation.failureSignals) ?? [];
    expect(signals).toContain('manualInterrupt');
    expect(signals).toContain('testRunFailed');
    expect(signals).toContain('error');
    expect(signals).toContain('nonZeroExit(1)');
  });

  it('captures sqlite runtime exceptions as telemetry failures', async () => {
    await ingestFixture('session-sqlite-error.json', 'session-sqlite-error');

    const metric = getMetric('session-sqlite-error', 'request_e91c7092-5617-4374-bb85-4c427f1bd351');
    expect(metric).toBeDefined();
    expect(metric?.terminalFailureCount ?? 0).toBeGreaterThan(0);
    expect(metric?.failureReasons).toEqual(expect.arrayContaining(['terminalOutput', 'terminal:error']));

    const signals = metric?.terminalInvocations.flatMap((invocation) => invocation.failureSignals) ?? [];
    expect(signals).toContain('error');
  });

  it('tracks missing module stack traces via failure signals', async () => {
    await ingestFixture('session-missing-module.json', 'session-missing-module');

    const metric = getMetric('session-missing-module', 'request_906114ef-ed8e-4858-8f88-8b76fbf811e7');
    expect(metric).toBeDefined();
    expect(metric?.terminalFailureCount ?? 0).toBeGreaterThan(0);
    expect(metric?.failureReasons).toEqual(expect.arrayContaining(['terminalOutput', 'terminal:error']));

    const signals = metric?.terminalInvocations.flatMap((invocation) => invocation.failureSignals) ?? [];
    expect(signals).toContain('error');
    expect(metric?.terminalInvocations.some((invocation) => invocation.outputPreview?.includes('Cannot find module'))).toBe(true);
  });
});
