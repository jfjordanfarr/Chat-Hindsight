import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ingestCopilotSession,
  loadWorkspaceConfig,
  materializeView,
  openDatabase,
  type WorkspaceConfig,
} from '@chat-hindsight/core';

describe('materialized view pipeline', () => {
  let workspaceRoot: string;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let config: WorkspaceConfig;
  let sessionIds: string[] = [];

  beforeAll(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-views-'));
    config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    config.views = buildViewConfigs();
    config.persistence.views.destination = 'artifacts/views';
    db = await openDatabase({ workspaceRoot });

    const fixtures = ['session-alpha.json', 'session-beta.json'];
    for (const fixture of fixtures) {
      const sessionPath = path.resolve('tests/fixtures/copilot-sessions', fixture);
      const result = await ingestCopilotSession({ sessionPath, workspaceRoot, config, db });
      sessionIds.push(result.sessionId);
    }
  });

  afterAll(async () => {
    await db.close();
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it('materializes the configured views without cross-contamination', async () => {
    const instructions = await materializeView({ db, workspaceRoot, config, viewId: 'instructions', sessionIds });
    expect(instructions.persisted).toBe(true);
    expect(instructions.windowCount).toBeGreaterThan(0);
    expect(instructions.artifactPath).toMatch(/instructions\/view-/);
    expect(instructions.content).toContain('# Materialized View — instructions');

    const alerts = await materializeView({ db, workspaceRoot, config, viewId: 'alerts', sessionIds });
    expect(alerts.persisted).toBe(true);
    expect(alerts.artifactPath).toMatch(/alerts\/view-/);
    expect(alerts.content).toContain('Materialized View');

    const chronology = await materializeView({ db, workspaceRoot, config, viewId: 'chronology', sessionIds });
    expect(chronology.persisted).toBe(true);
    expect(chronology.artifactPath).toMatch(/chronology\/view-/);
    const parsed = JSON.parse(chronology.content) as { viewId: string; sessions: unknown[] };
    expect(parsed.viewId).toBe('chronology');
    expect(Array.isArray(parsed.sessions)).toBe(true);

    expect(instructions.artifactPath).not.toBe(alerts.artifactPath);
    expect(alerts.artifactPath).not.toBe(chronology.artifactPath);
  });
});

function buildViewConfigs(): WorkspaceConfig['views'] {
  return [
    {
      id: 'instructions',
      focus: 'instructions',
      windowRadius: 1,
      outputFormat: 'markdown',
      destination: 'artifacts/instructions',
      persist: true,
    },
    {
      id: 'alerts',
      focus: 'alerts',
      windowRadius: 0,
      outputFormat: 'markdown',
      destination: 'artifacts/alerts',
      persist: true,
    },
    {
      id: 'chronology',
      focus: 'chronology',
      windowRadius: 2,
      outputFormat: 'json',
      destination: 'artifacts/chronology',
      persist: true,
    },
  ];
}
