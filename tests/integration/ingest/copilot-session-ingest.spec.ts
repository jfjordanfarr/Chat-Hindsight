import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, closeDatabase } from '@chat-hindsight/core';
import { SessionRepository } from '@chat-hindsight/core/repositories/sessionRepository';
import { ingestCopilotSession } from '@chat-hindsight/core/ingest/sessionIngestor';
import { createTestWorkspaceConfig } from '../../support/testWorkspaceConfig.js';

const fixturesDir = fileURLToPath(new URL('../../fixtures/copilot-sessions/', import.meta.url));

describe('Copilot session ingest pipeline', () => {
  let workspaceRoot: string;
  let config: ReturnType<typeof createTestWorkspaceConfig>;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let sessionRepository: SessionRepository;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'chat-hindsight-ingest-'));
    config = createTestWorkspaceConfig(workspaceRoot);
    db = await openDatabase({ workspaceRoot });
    sessionRepository = new SessionRepository(db);
  });

  afterEach(async () => {
    await closeDatabase(db);
    await rm(workspaceRoot, { recursive: true, force: true });
  });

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
});
