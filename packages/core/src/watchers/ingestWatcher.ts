import type Database from 'better-sqlite3';
import chokidar, { type FSWatcher } from 'chokidar';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import {
  resolveCopilotWorkspaceLocation,
  type CopilotWorkspaceLocation,
  type WorkspaceStorageResolverOptions,
} from '../copilot/workspaceStorageResolver.js';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import { ingestCopilotSession, type SessionIngestResult } from '../ingest/sessionIngestor.js';

export interface IngestWatcherCallbacks {
  onReady?(event: { chatSessionsPath: string; workspaceStorageHash: string }): void;
  onSessionQueued?(event: { sessionPath: string }): void;
  onSessionStarted?(event: { sessionPath: string }): void;
  onSessionCompleted?(event: { sessionPath: string; result: SessionIngestResult }): void;
  onSessionSkipped?(event: { sessionPath: string; reason: string }): void;
  onSessionError?(event: { sessionPath: string; error: unknown }): void;
}

export interface CreateIngestWatcherOptions {
  workspaceRoot: string;
  config: WorkspaceConfig;
  db: Database.Database;
  logger?: Pick<Console, 'info' | 'warn' | 'error' | 'debug'>;
  callbacks?: IngestWatcherCallbacks;
  chatSessionsPath?: string;
  workspaceStorageHash?: string;
  resolverOptions?: WorkspaceStorageResolverOptions;
}

export interface IngestWatcherController {
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly chatSessionsPath?: string;
  readonly workspaceStorageHash?: string;
}

interface QueueItem {
  path: string;
}

export async function createIngestWatcher(options: CreateIngestWatcherOptions): Promise<IngestWatcherController> {
  const logger = options.logger;
  const callbacks = options.callbacks;
  const debounceMs = Math.max(0, options.config.watcher.debounceMs ?? 0);
  const maxConcurrent = Math.max(1, options.config.watcher.maxConcurrentSessions ?? 1);
  let watcher: FSWatcher | undefined;
  let started = false;
  let stopped = false;
  let readyPromise: Promise<void> | undefined;
  let readyResolve: (() => void) | undefined;
  let readyReject: ((error: unknown) => void) | undefined;
  let readySettled = false;
  let chatSessionsPath: string | undefined;
  let workspaceStorageHash: string | undefined;
  let effectiveConfig: WorkspaceConfig = options.config;
  const queue: QueueItem[] = [];
  const queuedPaths = new Set<string>();
  const debounceTimers = new Map<string, NodeJS.Timeout>();
  const processedSignatures = new Map<string, string>();
  let activeWorkers = 0;

  function ensureReadyPromise() {
    if (!readyPromise) {
      readyPromise = new Promise<void>((resolve, reject) => {
        readyResolve = resolve;
        readyReject = reject;
      });
    }
    return readyPromise;
  }

  async function resolveLocation(): Promise<CopilotWorkspaceLocation> {
    if (options.chatSessionsPath) {
      return {
        chatSessionsPath: path.resolve(options.chatSessionsPath),
        workspaceStorageHash: options.workspaceStorageHash ?? options.config.cache.workspaceStorageHash ?? 'unknown',
        workspaceJsonPath: '',
        resolvedFrom: 'override-path',
      } satisfies CopilotWorkspaceLocation;
    }

    const resolverOptions: WorkspaceStorageResolverOptions = {
      workspaceFolder: options.workspaceRoot,
      config: options.config,
      ...(options.resolverOptions ?? {}),
    };
    return resolveCopilotWorkspaceLocation(resolverOptions);
  }

  function withWorkspaceHash(config: WorkspaceConfig, hash: string | undefined): WorkspaceConfig {
    if (!hash || config.cache.workspaceStorageHash === hash) {
      return config;
    }
    return {
      ...config,
      cache: {
        ...config.cache,
        workspaceStorageHash: hash,
      },
    };
  }

  function scheduleSession(sessionPath: string) {
    if (stopped) return;
    const absolute = path.resolve(sessionPath);
    const existing = debounceTimers.get(absolute);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      debounceTimers.delete(absolute);
      if (queuedPaths.has(absolute)) {
        return;
      }
      queuedPaths.add(absolute);
      queue.push({ path: absolute });
      callbacks?.onSessionQueued?.({ sessionPath: absolute });
      drainQueue();
    }, debounceMs);
    debounceTimers.set(absolute, timer);
  }

  function drainQueue() {
    if (stopped) return;
    while (activeWorkers < maxConcurrent && queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      queuedPaths.delete(item.path);
      activeWorkers += 1;
      processSession(item.path)
        .catch((error) => {
          logger?.error?.('Unhandled ingest watcher error', item.path, error);
        })
        .finally(() => {
          activeWorkers = Math.max(0, activeWorkers - 1);
          if (!stopped) {
            drainQueue();
          }
        });
    }
  }

  async function processSession(sessionPath: string) {
    callbacks?.onSessionStarted?.({ sessionPath });
    logger?.info?.(`Starting ingestion for ${sessionPath}`);
    try {
      const fileStats = await stat(sessionPath);
      const signature = `${fileStats.size}:${fileStats.mtimeMs}`;
      if (processedSignatures.get(sessionPath) === signature) {
        callbacks?.onSessionSkipped?.({ sessionPath, reason: 'unchanged' });
        logger?.debug?.(`Skipping ${sessionPath} (no changes since last ingest)`);
        return;
      }

      const result = await ingestCopilotSession({
        sessionPath,
        workspaceRoot: options.workspaceRoot,
        config: effectiveConfig,
        db: options.db,
      });
      processedSignatures.set(sessionPath, signature);
      callbacks?.onSessionCompleted?.({ sessionPath, result });
      logger?.info?.(
        `Session ${result.sessionId} ingested (${result.windowCount} windows, summary=${result.summaryPath ?? 'none'})`
      );
    } catch (error) {
      callbacks?.onSessionError?.({ sessionPath, error });
      logger?.error?.('Error ingesting session', sessionPath, error);
    }
  }

  async function startWatcher() {
    if (started) {
      return ensureReadyPromise();
    }
    started = true;
    const ready = ensureReadyPromise();
    try {
      const location = await resolveLocation();
      chatSessionsPath = location.chatSessionsPath;
      workspaceStorageHash = location.workspaceStorageHash;
      effectiveConfig = withWorkspaceHash(options.config, workspaceStorageHash);

      watcher = chokidar.watch(path.join(chatSessionsPath, '*.json'), {
        ignoreInitial: false,
        awaitWriteFinish: {
          stabilityThreshold: 2000,
          pollInterval: 250,
        },
      });

      watcher.on('add', (filePath) => scheduleSession(filePath));
      watcher.on('change', (filePath) => scheduleSession(filePath));
      watcher.on('error', (error) => {
        logger?.error?.('Watcher error', error);
        if (!readySettled) {
          readyReject?.(error);
          readyResolve = undefined;
          readyReject = undefined;
          readyPromise = undefined;
          started = false;
        }
        callbacks?.onSessionError?.({ sessionPath: '', error });
      });
      watcher.on('ready', () => {
        readySettled = true;
        callbacks?.onReady?.({ chatSessionsPath: chatSessionsPath!, workspaceStorageHash: workspaceStorageHash! });
        logger?.info?.(
          `Ingest watcher ready. Watching ${chatSessionsPath} (workspace hash ${workspaceStorageHash ?? 'unknown'})`
        );
        readyResolve?.();
        readyResolve = undefined;
        readyReject = undefined;
      });
    } catch (error) {
      readyReject?.(error);
      readyResolve = undefined;
      readyReject = undefined;
      readyPromise = undefined;
      started = false;
      throw error;
    }
    return ready;
  }

  async function stopWatcher() {
    stopped = true;
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
    queue.length = 0;
    queuedPaths.clear();
    if (watcher) {
      await watcher.close();
      watcher = undefined;
    }
  }

  return {
    get chatSessionsPath() {
      return chatSessionsPath;
    },
    get workspaceStorageHash() {
      return workspaceStorageHash;
    },
    async start() {
      return startWatcher();
    },
    async stop() {
      await stopWatcher();
    },
  } satisfies IngestWatcherController;
}
