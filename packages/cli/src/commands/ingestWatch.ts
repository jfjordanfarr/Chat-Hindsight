import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  createIngestWatcher,
  evaluateRepeatedFailureInsights,
  generateLiveConversationReport,
  loadWorkspaceConfig,
  openDatabase,
} from '@chat-hindsight/core';

export interface IngestWatchCommandOptions {
  workspaceRoot?: string;
  autoShutdownMs?: number;
}

export async function ingestWatchCommand(options: IngestWatchCommandOptions = {}): Promise<void> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const autoShutdownMs = options.autoShutdownMs ?? parseAutoShutdown(process.env.CHAT_HINDSIGHT_AUTOSHUTDOWN_MS);
  const db = await openDatabase({ workspaceRoot });
  let liveReportQueue: Promise<void> = Promise.resolve();

  const scheduleLiveReportRefresh = (reason: string) => {
    liveReportQueue = liveReportQueue
      .catch(() => {})
      .then(async () => {
        try {
          const result = await refreshLiveReport({ workspaceRoot, workspaceId: config.workspaceId, db });
          console.log(
            `[LiveReport] Updated after ${reason}: ${path.relative(workspaceRoot, result.markdownPath)} (${result.summary.totalAttempts} commands)`
          );
        } catch (error) {
          console.error(`[LiveReport] Failed after ${reason}`, error);
        }
      });
  };

  const watcher = await createIngestWatcher({
    workspaceRoot,
    config,
    db,
    logger: console,
    callbacks: {
      onReady: (info) => {
        console.log(`Watching Copilot sessions in ${info.chatSessionsPath} (hash ${info.workspaceStorageHash}).`);
      },
      onSessionQueued: (event) => {
        console.log(`Queued ingest for ${path.basename(event.sessionPath)}.`);
      },
      onSessionStarted: (event) => {
        console.log(`Processing ${path.basename(event.sessionPath)}...`);
      },
      onSessionCompleted: (event) => {
        console.log(
          `Completed ${path.basename(event.sessionPath)} → summary ${event.result.summaryPath ?? 'n/a'} (${event.result.windowCount} windows).`
        );
        const insights = evaluateRepeatedFailureInsights({ db, workspaceId: config.workspaceId, config });
        if (insights.length > 0) {
          console.log(`Detected ${insights.length} repeated failure insight(s).`);
        }
        scheduleLiveReportRefresh(`ingest:${path.basename(event.sessionPath)}`);
      },
      onSessionSkipped: (event) => {
        console.log(`Skipped ${path.basename(event.sessionPath)} (${event.reason}).`);
      },
      onSessionError: (event) => {
        const label = event.sessionPath ? path.basename(event.sessionPath) : 'watcher';
        console.error(`Error while processing ${label}:`, event.error);
      },
    },
  });

  let shuttingDown = false;
  let resolveShutdown: (() => void) | undefined;
  const waitForShutdown = new Promise<void>((resolve) => {
    resolveShutdown = resolve;
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('Stopping watcher...');
    await watcher.stop();
    db.close();
    resolveShutdown?.();
  };

  await watcher.start();
  scheduleLiveReportRefresh('startup');
  console.log('Ingest watcher running. Press Ctrl+C to stop.');

  if (autoShutdownMs && autoShutdownMs > 0) {
    const timeout = setTimeout(() => {
      console.log(`Auto-shutdown after ${autoShutdownMs}ms (CHAT_HINDSIGHT_AUTOSHUTDOWN_MS).`);
      shutdown().catch((error) => {
        console.error('Auto-shutdown failed to stop watcher', error);
      });
    }, autoShutdownMs);
    timeout.unref?.();
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('SIGBREAK', shutdown);

  await waitForShutdown;
}

const LIVE_REPORT_DIR = path.join('AI-Agent-Workspace', 'ChatHistory', 'derived', 'live');
const LIVE_REPORT_MARKDOWN = 'live-report.md';
const LIVE_REPORT_JSON = 'live-report.json';

interface RefreshLiveReportOptions {
  workspaceRoot: string;
  workspaceId: string;
  db: Awaited<ReturnType<typeof openDatabase>>;
}

async function refreshLiveReport(options: RefreshLiveReportOptions) {
  const report = generateLiveConversationReport({ db: options.db, workspaceId: options.workspaceId });
  const liveDir = path.join(options.workspaceRoot, LIVE_REPORT_DIR);
  await mkdir(liveDir, { recursive: true });
  const markdownPath = path.join(liveDir, LIVE_REPORT_MARKDOWN);
  const jsonPath = path.join(liveDir, LIVE_REPORT_JSON);
  await Promise.all([
    writeFile(markdownPath, report.markdown, 'utf8'),
    writeFile(jsonPath, JSON.stringify(report, null, 2), 'utf8'),
  ]);
  return { markdownPath, jsonPath, summary: report.summary };
}

function parseAutoShutdown(value?: string): number | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return undefined;
  }
  return numeric;
}
