import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingestCopilotSession } from '@chat-hindsight/core/ingest/sessionIngestor';
import { openDatabase, closeDatabase } from '@chat-hindsight/core';
import type { WorkspaceConfig } from '@chat-hindsight/core/config/workspaceConfig';
import { InsightRepository } from '@chat-hindsight/core/repositories/insightRepository';
import { evaluateRepeatedFailureInsights } from '@chat-hindsight/core/insights/repeatedFailureService';

const fixturesDir = fileURLToPath(new URL('../../fixtures/copilot-sessions/', import.meta.url));

describe('Repeated failure insights replay', () => {
  let workspaceRoot: string;
  let config: WorkspaceConfig;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let insightRepository: InsightRepository;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(tmpdir(), 'chat-hindsight-replay-'));
    config = createTestConfig();
    db = await openDatabase({ workspaceRoot });
    insightRepository = new InsightRepository(db);
  });

  afterEach(async () => {
    await closeDatabase(db);
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it('raises a repeated failure insight once three occurrences happen within two sessions', async () => {
    const sessionPaths = ['session-replay-fail-1.json', 'session-replay-fail-2.json'].map((name) =>
      path.join(fixturesDir, name)
    );

    await ingestCopilotSession({ sessionPath: sessionPaths[0], workspaceRoot, config, db });
    evaluateRepeatedFailureInsights({ db, workspaceId: config.workspaceId, config });
    let insights = insightRepository.listByWorkspace(config.workspaceId);
    expect(insights).toHaveLength(0);

    await ingestCopilotSession({ sessionPath: sessionPaths[1], workspaceRoot, config, db });
    evaluateRepeatedFailureInsights({ db, workspaceId: config.workspaceId, config });

    insights = insightRepository.listByWorkspace(config.workspaceId);
    expect(insights).toHaveLength(1);

    const [insight] = insights;
    expect(insight.type).toBe('repeatedFailure');
    expect(insight.state).toBe('new');
    expect(insight.signature).toContain('uv pip install speckit');
    expect(insight.evidence).toHaveLength(3);
  });
});

function createTestConfig(): WorkspaceConfig {
  return {
    workspaceId: 'insights-workspace',
    cache: {
      autoDiscover: false,
      overridePath: '',
      workspaceStorageHash: 'test-hash',
      pollIntervalMs: 1000,
    },
    watcher: {
      maxConcurrentSessions: 2,
      debounceMs: 10,
      retryBackoffMs: 100,
    },
    artifactNaming: {
      sessionSummaryPattern: 'YYYY-MM-DDTHHmmssSSSZ.SUMMARY.md',
      dayNarrativePattern: 'YYYY-MM-DD.NARRATIVE.md',
    },
    persistence: {
      mirror: { enabled: false, destination: 'mirror', trackInGit: false },
      sessionSummaries: { enabled: false, destination: 'summaries', trackInGit: false },
      dayNarratives: { enabled: false, destination: 'narratives', trackInGit: false },
      views: { enabled: false, destination: 'views', trackInGit: false },
      insights: { enabled: false, destination: 'insights', trackInGit: false },
    },
    llm: {
      adapter: 'vscode-provider',
      provider: 'copilot',
      model: 'default',
      temperature: 0.2,
    },
    insights: {
      repeatedFailure: {
        occurrences: 3,
        windowSessions: 2,
      },
    },
    views: [
      {
        id: 'instructions',
        focus: 'instructions',
        windowRadius: 1,
        outputFormat: 'markdown',
        destination: 'views/instructions',
        persist: false,
      },
    ],
  };
}
