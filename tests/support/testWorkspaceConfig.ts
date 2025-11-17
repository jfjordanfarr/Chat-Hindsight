import path from 'node:path';
import type { WorkspaceConfig } from '@chat-hindsight/core/config/workspaceConfig';

export function createTestWorkspaceConfig(workspaceRoot: string): WorkspaceConfig {
  return {
    workspaceId: 'test-workspace',
    cache: {
      autoDiscover: true,
      overridePath: path.join(workspaceRoot, 'cache'),
      workspaceStorageHash: 'test-hash',
      pollIntervalMs: 1000,
    },
    watcher: {
      maxConcurrentSessions: 2,
      debounceMs: 100,
      retryBackoffMs: 500,
    },
    artifactNaming: {
      sessionSummaryPattern: 'YYYY-MM-DDTHHmmssSSSZ_session-id.SUMMARY.md',
      dayNarrativePattern: 'YYYY-MM-DD.NARRATIVE.md',
    },
    persistence: {
      mirror: {
        enabled: true,
        destination: 'mirror',
        trackInGit: false,
      },
      sessionSummaries: {
        enabled: true,
        destination: 'summaries',
        trackInGit: false,
      },
      dayNarratives: {
        enabled: true,
        destination: 'day-narratives',
        trackInGit: false,
      },
      views: {
        enabled: true,
        destination: 'views',
        trackInGit: false,
      },
      insights: {
        enabled: true,
        destination: 'insights',
        trackInGit: false,
      },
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
        persist: true,
      },
    ],
  } satisfies WorkspaceConfig;
}
