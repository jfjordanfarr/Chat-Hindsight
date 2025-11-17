import path from 'node:path';
import process from 'node:process';
import {
  createIngestWatcher,
  loadWorkspaceConfig,
  openDatabase,
  evaluateRepeatedFailureInsights,
} from '@chat-hindsight/core';

export interface IngestWatchCommandOptions {
  workspaceRoot?: string;
}

export async function ingestWatchCommand(options: IngestWatchCommandOptions = {}): Promise<void> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const db = await openDatabase({ workspaceRoot });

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

  await watcher.start();
  console.log('Ingest watcher running. Press Ctrl+C to stop.');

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

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('SIGBREAK', shutdown);

  await waitForShutdown;
}
