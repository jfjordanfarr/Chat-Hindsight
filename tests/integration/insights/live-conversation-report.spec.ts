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

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'chat-hindsight-report-'));
    config = createTestWorkspaceConfig(workspaceRoot);
    db = await openDatabase({ workspaceRoot });
  });

  afterEach(async () => {
    await closeDatabase(db);
    await rm(workspaceRoot, { recursive: true, force: true });
  });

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
  });
});
