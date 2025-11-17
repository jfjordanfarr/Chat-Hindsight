import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ingestCopilotSession,
  loadWorkspaceConfig,
  openDatabase,
  registerViewRoutes,
  type WorkspaceConfig,
} from '@chat-hindsight/core';

describe('views routes', () => {
  let workspaceRoot: string;
  let config: WorkspaceConfig;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  let sessionIds: string[] = [];
  const app = Fastify();

  beforeAll(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-views-routes-'));
    config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    db = await openDatabase({ workspaceRoot });
    await ingestSessions(workspaceRoot, config, db);
    registerViewRoutes(app, {
      db,
      workspaceId: config.workspaceId,
      workspaceRoot,
      config,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    db.close();
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it('lists the configured view definitions', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/views' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: Array<{ id: string; name: string }> };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.some((view) => view.id === 'instructions')).toBe(true);
  });

  it('creates or updates a view via POST', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/views',
      payload: {
        id: 'api-view',
        name: 'API View',
        focus: 'alerts',
        windowRadius: 0,
        outputFormat: 'markdown',
        destination: 'artifacts/api',
        persist: false,
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { id: string; destination: string; persist: boolean };
    expect(body.id).toBe('api-view');
    expect(body.persist).toBe(false);
    expect(body.destination).toContain('artifacts/api');
  });

  it('materializes a view over the provided session ids', async () => {
    const targetSession = sessionIds[0];
    const response = await app.inject({
      method: 'POST',
      url: '/v1/views/instructions/materialize',
      payload: { sessionIds: [targetSession] },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { sessionCount: number; windowCount: number; artifactPath?: string };
    expect(body.sessionCount).toBe(1);
    expect(body.windowCount).toBeGreaterThan(0);
    expect(typeof body.artifactPath === 'string').toBe(true);
  });

  async function ingestSessions(root: string, cfg: WorkspaceConfig, database: Awaited<ReturnType<typeof openDatabase>>) {
    const fixtures = ['session-alpha.json', 'session-beta.json'];
    for (const fixture of fixtures) {
      const result = await ingestCopilotSession({
        sessionPath: path.resolve('tests/fixtures/copilot-sessions', fixture),
        workspaceRoot: root,
        config: cfg,
        db: database,
      });
      sessionIds.push(result.sessionId);
    }
  }
});
