import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewsCommand } from '@chat-hindsight/cli/commands/views.js';
import {
  ViewDefinitionStore,
  ingestCopilotSession,
  loadWorkspaceConfig,
  openDatabase,
  type WorkspaceConfig,
} from '@chat-hindsight/core';

describe('viewsCommand', () => {
  let workspaceRoot: string;

  beforeEach(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-views-cli-'));
  });

  afterEach(async () => {
    await rm(workspaceRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
    process.exitCode = 0;
  });

  it('lists view definitions from the workspace config', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await viewsCommand(['list'], { workspaceRoot });

    expect(logSpy.mock.calls.some(([line]) => typeof line === 'string' && line.includes('instructions'))).toBe(true);
  });

  it('creates a new view definition with the requested options', async () => {
    await viewsCommand(
      [
        'create',
        '--name',
        'Research Feed',
        '--focus',
        'research',
        '--destination',
        'artifacts/research',
        '--window-radius',
        '2',
        '--output-format',
        'json',
        '--persist',
        'false',
        '--redact',
        'secrets/*',
      ],
      { workspaceRoot }
    );

    const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    const db = await openDatabase({ workspaceRoot });
    const store = new ViewDefinitionStore({ db, workspaceId: config.workspaceId, workspaceRoot, config });
    const record = store.list().find((view) => view.name === 'Research Feed');
    db.close();

    expect(record).toBeDefined();
    expect(record?.outputFormat).toBe('json');
    expect(record?.windowRadius).toBe(2);
    expect(record?.persist).toBe(false);
    expect(record?.redactRules).toEqual(['secrets/*']);
    expect(record?.destination).toContain('artifacts/research');
  });

  it('materializes a view and logs the emitted artifact', async () => {
    const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    const db = await openDatabase({ workspaceRoot });

    await ingestSampleSessions({ workspaceRoot, config, db });
    db.close();

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await viewsCommand(['materialize', 'instructions'], { workspaceRoot });

    expect(logSpy.mock.calls.some(([line]) => typeof line === 'string' && line.includes('Materialized instructions'))).toBe(true);
    expect(logSpy.mock.calls.some(([line]) => typeof line === 'string' && line.includes('Artifact:'))).toBe(true);
  });
});

async function ingestSampleSessions(options: { workspaceRoot: string; config: WorkspaceConfig; db: Awaited<ReturnType<typeof openDatabase>> }) {
  const fixtures = ['session-alpha.json', 'session-beta.json'];
  for (const fixture of fixtures) {
    await ingestCopilotSession({
      sessionPath: path.resolve('tests/fixtures/copilot-sessions', fixture),
      workspaceRoot: options.workspaceRoot,
      config: options.config,
      db: options.db,
    });
  }
}
