import chokidar, { type FSWatcher } from 'chokidar';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { generateRehydrationReport, persistRehydrationReport, type RehydrationReport } from '../rehydration/reportGenerator.js';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';

export interface AutosummaryRecoveryWatcherOptions {
  workspaceRoot: string;
  config: WorkspaceConfig;
  rawRoot?: string;
  outputDir?: string;
  windowSize?: number;
  commandWindow?: number;
  commandLimit?: number;
  conversationLimit?: number;
  summaryPath?: string;
  censusPath?: string;
  logger?: Pick<Console, 'info' | 'warn' | 'error' | 'debug'>;
  debounceMs?: number;
  stabilityThresholdMs?: number;
  pollIntervalMs?: number;
  callbacks?: AutosummaryRecoveryWatcherCallbacks;
}

export interface AutosummaryRecoveryWatcherCallbacks {
  onReady?(event: { rawRoot: string }): void;
  onAutosummaryDetected?(event: { sessionPath: string; newEvents: RehydrationReport['autosummaryEvents'] }): void;
  onReportWritten?(event: { sessionPath: string; reportPath: string; report: RehydrationReport }): void;
  onNoOp?(event: { sessionPath: string }): void;
  onError?(event: { sessionPath: string; error: unknown }): void;
}

export interface AutosummaryRecoveryWatcherController {
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly rawRoot: string;
}

interface SessionState {
  knownEvents: Set<string>;
}

export async function createAutosummaryRecoveryWatcher(
  options: AutosummaryRecoveryWatcherOptions
): Promise<AutosummaryRecoveryWatcherController> {
  const rawRoot = resolveRawRoot(options);
  const logger = options.logger;
  const callbacks = options.callbacks;
  const debounceMs = Math.max(0, options.debounceMs ?? 500);
  const stabilityThreshold = Math.max(0, options.stabilityThresholdMs ?? 1500);
  const pollInterval = Math.max(50, options.pollIntervalMs ?? 200);
  let watcher: FSWatcher | undefined;
  let started = false;
  let stopped = false;
  let ready = false;
  const pendingTimers = new Map<string, NodeJS.Timeout>();
  const sessionState = new Map<string, SessionState>();

  function resolveRawRoot(opts: AutosummaryRecoveryWatcherOptions): string {
    if (opts.rawRoot) {
      return path.resolve(opts.rawRoot);
    }
    const destination = opts.config.persistence.mirror.destination;
    return path.isAbsolute(destination) ? destination : path.resolve(opts.workspaceRoot, destination);
  }

  function getSessionState(sessionPath: string): SessionState {
    let state = sessionState.get(sessionPath);
    if (!state) {
      state = { knownEvents: new Set<string>() };
      sessionState.set(sessionPath, state);
    }
    return state;
  }

  function scheduleProcess(sessionPath: string) {
    if (stopped) return;
    const absolute = path.resolve(sessionPath);
    const existing = pendingTimers.get(absolute);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      pendingTimers.delete(absolute);
      processSession(absolute).catch((error) => {
        logger?.error?.('Autosummary recovery watcher error', error);
        callbacks?.onError?.({ sessionPath: absolute, error });
      });
    }, debounceMs);
    pendingTimers.set(absolute, timer);
  }

  async function primeSession(sessionPath: string) {
    try {
      const state = getSessionState(sessionPath);
      const { report } = await generateRehydrationReport({
        rawPath: sessionPath,
        windowSize: options.windowSize,
        commandWindow: options.commandWindow,
        commandLimit: options.commandLimit,
        conversationLimit: options.conversationLimit,
        summaryPath: options.summaryPath,
        censusPath: options.censusPath,
      });
      for (const event of report.autosummaryEvents) {
        state.knownEvents.add(makeEventKey(sessionPath, event.lineNumber));
      }
    } catch (error) {
      logger?.warn?.(`Failed to prime autosummary state for ${sessionPath}`, error);
      callbacks?.onError?.({ sessionPath, error });
    }
  }

  async function processSession(sessionPath: string) {
    if (!ready) {
      await primeSession(sessionPath);
      return;
    }

    const state = getSessionState(sessionPath);
    const { report } = await generateRehydrationReport({
      rawPath: sessionPath,
      windowSize: options.windowSize,
      commandWindow: options.commandWindow,
      commandLimit: options.commandLimit,
      conversationLimit: options.conversationLimit,
      summaryPath: options.summaryPath,
      censusPath: options.censusPath,
    });

    const newEvents = report.autosummaryEvents.filter((event) => {
      const key = makeEventKey(sessionPath, event.lineNumber);
      return !state.knownEvents.has(key);
    });

    for (const event of report.autosummaryEvents) {
      state.knownEvents.add(makeEventKey(sessionPath, event.lineNumber));
    }

    if (newEvents.length === 0) {
      callbacks?.onNoOp?.({ sessionPath });
      return;
    }

    callbacks?.onAutosummaryDetected?.({ sessionPath, newEvents });
    const reportPath = await persistRehydrationReport(report, {
      outputDir: options.outputDir,
    });
    callbacks?.onReportWritten?.({ sessionPath, reportPath, report });
    logger?.info?.(`Autosummary detected for ${sessionPath}; recovery artifact -> ${reportPath}`);
  }

  async function startWatcher() {
    if (started) return;
    started = true;

    if (!existsSync(rawRoot)) {
      throw new Error(`Autosummary recovery watcher: raw root not found at ${rawRoot}`);
    }

    watcher = chokidar.watch(path.join(rawRoot, '**/*.json'), {
      ignoreInitial: false,
      awaitWriteFinish: {
        stabilityThreshold,
        pollInterval,
      },
    });

    watcher.on('add', (filePath) => scheduleProcess(filePath));
    watcher.on('change', (filePath) => scheduleProcess(filePath));
    watcher.on('error', (error) => {
      logger?.error?.('Autosummary recovery watcher encountered an error', error);
      callbacks?.onError?.({ sessionPath: rawRoot, error });
    });
    watcher.on('ready', () => {
      ready = true;
      callbacks?.onReady?.({ rawRoot });
      logger?.info?.(`Autosummary recovery watcher ready (watching ${rawRoot})`);
    });
  }

  async function stopWatcher() {
    stopped = true;
    for (const timer of pendingTimers.values()) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    if (watcher) {
      await watcher.close();
      watcher = undefined;
    }
  }

  return {
    get rawRoot() {
      return rawRoot;
    },
    async start() {
      await startWatcher();
    },
    async stop() {
      await stopWatcher();
    },
  } satisfies AutosummaryRecoveryWatcherController;
}

function makeEventKey(sessionPath: string, lineNumber: number): string {
  return `${path.resolve(sessionPath)}:${lineNumber}`;
}
