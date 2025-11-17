import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import { ViewDefinitionStore } from './viewDefinitionStore.js';
import { ViewRepository, type ViewDefinitionRecord } from '../repositories/viewRepository.js';

export interface MaterializeViewOptions {
  db: Database.Database;
  workspaceRoot: string;
  config: WorkspaceConfig;
  viewId: string;
  sessionIds?: string[];
  clock?: () => number;
}

export interface MaterializeViewResult {
  viewId: string;
  sessionCount: number;
  windowCount: number;
  checksum: string;
  persisted: boolean;
  artifactPath?: string;
  absolutePath?: string;
  content: string;
}

const SELECT_WINDOWS_BASE = `
  SELECT
    nw.id,
    nw.session_id,
    nw.window_start,
    nw.window_end,
    nw.summary_markdown,
    nw.quotes,
    nw.checksum,
    s.session_title,
    s.creation_date
  FROM narrative_windows nw
  JOIN sessions s ON s.id = nw.session_id
  WHERE nw.view_id = @viewId
`;

export async function materializeView(options: MaterializeViewOptions): Promise<MaterializeViewResult> {
  const clock = options.clock ?? Date.now;
  const startedAt = clock();
  const store = new ViewDefinitionStore({
    db: options.db,
    workspaceId: options.config.workspaceId,
    workspaceRoot: options.workspaceRoot,
    config: options.config,
    clock,
  });
  const definition = store.get(options.viewId);
  if (!definition) {
    throw new Error(`View ${options.viewId} does not exist for workspace ${options.config.workspaceId}`);
  }

  const windows = fetchWindows(options.db, definition.id, options.sessionIds);
  const grouped = groupBySession(windows, options.sessionIds);
  const checksum = hashWindowChecksums(windows.map((window) => window.checksum));
  const content = renderContent(definition, grouped, clock());
  const artifactInfo = definition.persist ? await writeArtifact(options.workspaceRoot, definition, content) : undefined;
  recordRun(options.db, {
    view: definition,
    sessionIds: grouped.map((group) => group.sessionId),
    checksum,
    durationMs: clock() - startedAt,
    artifactPath: artifactInfo?.relativePath,
    clock,
  });

  return {
    viewId: definition.id,
    sessionCount: grouped.length,
    windowCount: windows.length,
    checksum,
    persisted: Boolean(artifactInfo),
    artifactPath: artifactInfo?.relativePath,
    absolutePath: artifactInfo?.absolutePath,
    content,
  };
}

interface WindowRow {
  id: string;
  session_id: string;
  window_start: number;
  window_end: number;
  summary_markdown: string;
  quotes: string;
  checksum: string;
  session_title: string | null;
  creation_date: number;
}

interface MaterializedWindow {
  id: string;
  sessionId: string;
  sessionTitle?: string;
  creationDate: number;
  windowStart: number;
  windowEnd: number;
  summary: string;
  checksum: string;
  quotes: Array<{ role: string; text: string; turnIndex: number; timestamp: number }>;
}

interface SessionGroup {
  sessionId: string;
  sessionTitle?: string;
  creationDate: number;
  windows: MaterializedWindow[];
}

function fetchWindows(db: Database.Database, viewId: string, sessionIds?: string[]): MaterializedWindow[] {
  const conditions: string[] = [];
  const params: Record<string, unknown> = { viewId };
  if (sessionIds && sessionIds.length > 0) {
    const placeholders = sessionIds.map((_, index) => `@session_${index}`).join(',');
    sessionIds.forEach((sessionId, index) => {
      params[`session_${index}`] = sessionId;
    });
    conditions.push(`nw.session_id IN (${placeholders})`);
  }

  const sql = [SELECT_WINDOWS_BASE, conditions.length ? `AND ${conditions.join(' AND ')}` : '', 'ORDER BY s.creation_date ASC, nw.window_start ASC']
    .filter(Boolean)
    .join('\n');
  const rows = db.prepare(sql).all(params) as WindowRow[];
  return rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    summary: row.summary_markdown,
    checksum: row.checksum,
    quotes: parseJson<Array<{ role: string; text: string; turnIndex: number; timestamp: number }>>(row.quotes, []),
    sessionTitle: row.session_title ?? undefined,
    creationDate: row.creation_date,
  }));
}

function groupBySession(windows: MaterializedWindow[], orderedSessionIds?: string[]): SessionGroup[] {
  const groupsMap = new Map<string, SessionGroup>();
  for (const window of windows) {
    const key = window.sessionId;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        sessionId: key,
        sessionTitle: window.sessionTitle,
        creationDate: window.creationDate,
        windows: [],
      });
    }
    groupsMap.get(key)!.windows.push(window);
  }

  const groups = Array.from(groupsMap.values());
  if (orderedSessionIds && orderedSessionIds.length > 0) {
    const orderMap = new Map(orderedSessionIds.map((id, index) => [id, index] as const));
    groups.sort((a, b) => {
      const left = orderMap.get(a.sessionId) ?? Number.MAX_SAFE_INTEGER;
      const right = orderMap.get(b.sessionId) ?? Number.MAX_SAFE_INTEGER;
      if (left === right) {
        return a.creationDate - b.creationDate;
      }
      return left - right;
    });
  } else {
    groups.sort((a, b) => a.creationDate - b.creationDate);
  }
  return groups;
}

function renderContent(definition: ViewDefinitionRecord, groups: SessionGroup[], generatedAt: number): string {
  if (definition.outputFormat === 'json') {
    const payload = {
      viewId: definition.id,
      name: definition.name,
      generatedAt: new Date(generatedAt).toISOString(),
      sessions: groups.map((group) => ({
        sessionId: group.sessionId,
        sessionTitle: group.sessionTitle,
        creationDate: new Date(group.creationDate).toISOString(),
        windows: group.windows.map((window) => ({
          id: window.id,
          windowStart: window.windowStart,
          windowEnd: window.windowEnd,
          summary: window.summary,
          checksum: window.checksum,
          quotes: window.quotes,
        })),
      })),
    };
    return JSON.stringify(payload, null, 2);
  }

  const lines: string[] = [];
  lines.push(`# Materialized View — ${definition.name}`);
  lines.push('');
  lines.push(`- View ID: ${definition.id}`);
  lines.push(`- Generated: ${new Date(generatedAt).toISOString()}`);
  lines.push(`- Sessions: ${groups.length}`);
  lines.push('');
  if (groups.length === 0) {
    lines.push('No narrative windows matched the request.');
    return lines.join('\n');
  }

  for (const group of groups) {
    lines.push(`## Session ${group.sessionTitle ?? group.sessionId}`);
    lines.push('');
    for (const window of group.windows) {
      lines.push(window.summary.trim());
      lines.push('');
    }
  }
  lines.push('---');
  lines.push(`Generated ${new Date(generatedAt).toISOString()} • View ${definition.id}`);
  return lines.join('\n');
}

async function writeArtifact(workspaceRoot: string, definition: ViewDefinitionRecord, content: string) {
  const absoluteDir = resolveDestination(workspaceRoot, definition.destination);
  await mkdir(absoluteDir, { recursive: true });
  const extension = definition.outputFormat === 'json' ? 'json' : 'md';
  const fileName = buildArtifactFileName(definition.id, content, extension);
  const absolutePath = path.join(absoluteDir, fileName);
  await writeFile(absolutePath, content, 'utf8');
  return {
    absolutePath,
    relativePath: normalizeForStore(path.relative(workspaceRoot, absolutePath)),
  };
}

function recordRun(
  db: Database.Database,
  params: {
    view: ViewDefinitionRecord;
    sessionIds: string[];
    checksum: string;
    durationMs: number;
    artifactPath?: string;
    clock: () => number;
  }
) {
  const repo = new ViewRepository(db);
  repo.recordRun({
    id: randomUUID(),
    viewId: params.view.id,
    sessionIds: params.sessionIds,
    artifactPath: params.artifactPath,
    status: 'succeeded',
    durationMs: params.durationMs,
    checksum: params.checksum,
    createdAt: params.clock(),
  });
}

function hashWindowChecksums(hashes: string[]): string {
  const hasher = createHash('sha256');
  for (const hash of hashes) {
    hasher.update(hash ?? '');
  }
  return hasher.digest('hex');
}

function resolveDestination(workspaceRoot: string, stored: string): string {
  const normalized = stored.replace(/\//g, path.sep);
  if (path.isAbsolute(normalized)) {
    return path.normalize(normalized);
  }
  return path.normalize(path.join(workspaceRoot, normalized));
}

function buildArtifactFileName(viewId: string, content: string, extension: string): string {
  const contentHash = createHash('sha1').update(content).digest('hex').slice(0, 12);
  return `view-${viewId}-${contentHash}.${extension}`;
}

function normalizeForStore(target: string): string {
  return target.replace(/\\/g, '/');
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
