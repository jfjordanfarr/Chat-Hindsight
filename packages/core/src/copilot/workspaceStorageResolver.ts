import { access, readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';

export type WorkspaceResolutionSource = 'override-path' | 'hash' | 'autodiscover';

export interface CopilotWorkspaceLocation {
  workspaceStorageHash: string;
  chatSessionsPath: string;
  workspaceJsonPath: string;
  resolvedFrom: WorkspaceResolutionSource;
}

export interface WorkspaceStorageResolverOptions {
  workspaceFolder?: string;
  config?: WorkspaceConfig;
  env?: NodeJS.ProcessEnv;
}

const ENV_CACHE_PATH = 'CHAT_HINDSIGHT_CACHE_PATH';
const ENV_CACHE_HASH = 'CHAT_HINDSIGHT_CACHE_HASH';

export async function resolveCopilotWorkspaceLocation(
  options: WorkspaceStorageResolverOptions = {}
): Promise<CopilotWorkspaceLocation> {
  const env = options.env ?? process.env;
  const config = options.config;
  const workspaceFolder = options.workspaceFolder ?? process.cwd();

  const overridePath = env[ENV_CACHE_PATH] ?? config?.cache.overridePath;
  if (overridePath) {
    return buildLocationFromPath(overridePath, 'override-path');
  }

  const hash = env[ENV_CACHE_HASH] ?? config?.cache.workspaceStorageHash;
  if (hash) {
    return buildLocationFromHash(hash, 'hash');
  }

  if (config && config.cache.autoDiscover === false) {
    throw new Error('Cache auto-discovery disabled. Provide CHAT_HINDSIGHT_CACHE_PATH or cache.workspaceStorageHash.');
  }

  const discovered = await discoverByWorkspaceFolder(workspaceFolder);
  if (!discovered) {
    throw new Error(
      `Unable to locate workspaceStorage entry for ${workspaceFolder}. ` +
        'Provide CHAT_HINDSIGHT_CACHE_PATH or configure cache.workspaceStorageHash.'
    );
  }

  return { ...discovered, resolvedFrom: 'autodiscover' };
}

async function buildLocationFromPath(targetPath: string, source: WorkspaceResolutionSource): Promise<CopilotWorkspaceLocation> {
  const normalized = path.resolve(targetPath);
  const hash = path.basename(normalized);
  const chatSessionsPath = await findChatSessionsDir(normalized);
  if (!chatSessionsPath) {
    throw new Error(`Path ${normalized} does not contain a chatSessions directory.`);
  }
  const workspaceJsonPath = path.join(normalized, 'workspace.json');
  return { workspaceStorageHash: hash, chatSessionsPath, workspaceJsonPath, resolvedFrom: source };
}

async function buildLocationFromHash(hash: string, source: WorkspaceResolutionSource): Promise<CopilotWorkspaceLocation> {
  const baseDirs = await getWorkspaceStorageCandidates();
  for (const base of baseDirs) {
    const candidate = path.join(base, hash);
    if (await exists(candidate)) {
      const chatSessionsPath = await findChatSessionsDir(candidate);
      if (chatSessionsPath) {
        return {
          workspaceStorageHash: hash,
          chatSessionsPath,
          workspaceJsonPath: path.join(candidate, 'workspace.json'),
          resolvedFrom: source,
        };
      }
    }
  }
  throw new Error(`workspaceStorage hash ${hash} not found in ${baseDirs.join(', ')}`);
}

async function discoverByWorkspaceFolder(workspaceFolder: string) {
  const normalizedWorkspace = normalizePath(workspaceFolder);
  const baseDirs = await getWorkspaceStorageCandidates();

  for (const base of baseDirs) {
    const entries = await safeReaddir(base);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const workspaceJsonPath = path.join(base, entry.name, 'workspace.json');
      if (!(await exists(workspaceJsonPath))) continue;
      const folderFromJson = await readWorkspaceFolder(workspaceJsonPath);
      if (!folderFromJson) continue;
      if (pathsEqual(folderFromJson, normalizedWorkspace)) {
        const chatSessionsPath = await findChatSessionsDir(path.join(base, entry.name));
        if (!chatSessionsPath) continue;
        return {
          workspaceStorageHash: entry.name,
          chatSessionsPath,
          workspaceJsonPath,
        } satisfies Omit<CopilotWorkspaceLocation, 'resolvedFrom'>;
      }
    }
  }
  return undefined;
}

async function readWorkspaceFolder(workspaceJsonPath: string): Promise<string | undefined> {
  try {
    const raw = await readFile(workspaceJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as { folder?: string };
    if (!parsed.folder) return undefined;
    return normalizePath(parsed.folder.startsWith('file://') ? fileURLToPath(parsed.folder) : parsed.folder);
  } catch {
    return undefined;
  }
}

async function findChatSessionsDir(workspaceStoragePath: string): Promise<string | undefined> {
  const candidates = [
    path.join(workspaceStoragePath, 'chatSessions'),
    path.join(workspaceStoragePath, 'copilot', 'chatSessions'),
    path.join(workspaceStoragePath, 'github.copilot-chat', 'chatSessions'),
  ];
  for (const candidate of candidates) {
    if (await exists(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function safeReaddir(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function normalizePath(p: string) {
  const normalized = path.normalize(p);
  return os.platform() === 'win32' ? normalized.toLowerCase() : normalized;
}

function pathsEqual(a: string, b: string) {
  return normalizePath(a) === normalizePath(b);
}

export async function getWorkspaceStorageCandidates(): Promise<string[]> {
  const candidates = new Set<string>();
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    candidates.add(path.join(appData, 'Code - Insiders', 'User', 'workspaceStorage'));
    candidates.add(path.join(appData, 'Code', 'User', 'workspaceStorage'));
    candidates.add(path.join(appData, 'VSCodium', 'User', 'workspaceStorage'));
  } else if (process.platform === 'darwin') {
    const base = path.join(home, 'Library', 'Application Support');
    candidates.add(path.join(base, 'Code - Insiders', 'User', 'workspaceStorage'));
    candidates.add(path.join(base, 'Code', 'User', 'workspaceStorage'));
    candidates.add(path.join(base, 'VSCodium', 'User', 'workspaceStorage'));
  } else {
    const base = path.join(home, '.config');
    candidates.add(path.join(base, 'Code - Insiders', 'User', 'workspaceStorage'));
    candidates.add(path.join(base, 'Code', 'User', 'workspaceStorage'));
    candidates.add(path.join(base, 'VSCodium', 'User', 'workspaceStorage'));
  }

  const existing: string[] = [];
  for (const candidate of candidates) {
    if (await exists(candidate)) {
      existing.push(candidate);
    }
  }
  return existing;
}
