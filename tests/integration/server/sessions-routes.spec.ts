import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, describe, it, beforeAll, afterAll } from 'vitest';
import { ingestCopilotSession, loadWorkspaceConfig, openDatabase, registerSessionRoutes } from '@chat-hindsight/core';

describe('sessions routes', () => {
  let workspaceRoot: string;
  let db: Awaited<ReturnType<typeof openDatabase>>;
  const app = Fastify();

  beforeAll(async () => {
    workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'chat-hindsight-server-'));
    const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
    db = await openDatabase({ workspaceRoot });
    const sessionFixture = path.resolve('tests/fixtures/copilot-sessions/session-alpha.json');
    await ingestCopilotSession({ sessionPath: sessionFixture, workspaceRoot, config, db });
    registerSessionRoutes(app, { db });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    db.close();
    await rm(workspaceRoot, { recursive: true, force: true });
  });

  it('lists sessions with the latest metadata', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/sessions' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: Array<{ id: string; status: string; workspaceId: string }>; nextCursor: null };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0]).toMatchObject({ status: 'summarized', workspaceId: 'chat-hindsight-dev' });
  });

  it('returns narrative windows for a session', async () => {
    const listResponse = await app.inject({ method: 'GET', url: '/v1/sessions' });
    const { data } = listResponse.json() as { data: Array<{ id: string }>; nextCursor: null };
    const sessionId = data[0].id;
    const windowsResponse = await app.inject({ method: 'GET', url: `/v1/sessions/${sessionId}/windows` });
    expect(windowsResponse.statusCode).toBe(200);
    const windows = windowsResponse.json() as { data: Array<{ sessionId: string; summary: string }> };
    expect(windows.data.length).toBeGreaterThan(0);
    expect(windows.data[0].sessionId).toBe(sessionId);
    expect(typeof windows.data[0].summary === 'string').toBe(true);
  });
});
