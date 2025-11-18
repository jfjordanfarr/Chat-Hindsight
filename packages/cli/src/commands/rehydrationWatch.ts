import path from 'node:path';
import process from 'node:process';
import {
  createAutosummaryRecoveryWatcher,
  loadWorkspaceConfig,
  type AutosummaryRecoveryWatcherController,
} from '@chat-hindsight/core';

interface ParsedArgs {
  summaryPath?: string;
  censusPath?: string;
  outputDir?: string;
  windowSize?: number;
  commandWindow?: number;
  commandLimit?: number;
  conversationLimit?: number;
}

export async function rehydrationWatchCommand(argv: string[] = []): Promise<void> {
  const workspaceRoot = process.cwd();
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const parsed = parseArgs(argv);

  const resolveOptionalPath = (value?: string) => (value ? path.resolve(workspaceRoot, value) : undefined);

  const watcher = await createAutosummaryRecoveryWatcher({
    workspaceRoot,
    config,
    outputDir: resolveOptionalPath(parsed.outputDir),
    summaryPath: resolveOptionalPath(parsed.summaryPath),
    censusPath: resolveOptionalPath(parsed.censusPath),
    windowSize: parsed.windowSize,
    commandWindow: parsed.commandWindow,
    commandLimit: parsed.commandLimit,
    conversationLimit: parsed.conversationLimit,
    logger: console,
    callbacks: {
      onReady: (event) => {
        console.log(`Autosummary recovery watcher listening on ${path.relative(workspaceRoot, event.rawRoot)}`);
      },
      onAutosummaryDetected: (event) => {
        const lines = event.newEvents.map((entry) => entry.lineNumber).join(', ');
        console.log(`Autosummary detected in ${path.basename(event.sessionPath)} at line(s): ${lines}`);
      },
      onReportWritten: (event) => {
        console.log(`Rehydration artifact written to ${path.relative(workspaceRoot, event.reportPath)}`);
        if (event.report.rehydrationPrompt?.text) {
          console.log('--- Rehydration prompt ---');
          console.log(event.report.rehydrationPrompt.text);
          console.log('--------------------------');
        }
        const health = event.report.artifactHealth;
        if (health) {
          console.log(
            `Artifact health: ${health.conversationCoverage}, commands ` +
              `${health.commandStatus.success}/${health.commandStatus.failure}/${health.commandStatus.unknown} ` +
              `(success/failure/unknown)`
          );
          if (health.notes?.length) {
            for (const note of health.notes.slice(0, 2)) {
              console.log(`⚠️  ${note}`);
            }
          }
        }
      },
      onError: (event) => {
        const label = event.sessionPath ? path.relative(workspaceRoot, event.sessionPath) : 'autosummary-watcher';
        console.error(`Autosummary recovery watcher error (${label}):`, event.error);
      },
    },
  });

  await runWatcherLifecycle(watcher);
}

async function runWatcherLifecycle(watcher: AutosummaryRecoveryWatcherController) {
  let shuttingDown = false;
  let resolveShutdown: (() => void) | undefined;
  const shutdownPromise = new Promise<void>((resolve) => {
    resolveShutdown = resolve;
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('Stopping autosummary recovery watcher...');
    await watcher.stop();
    resolveShutdown?.();
  };

  await watcher.start();
  console.log('Autosummary recovery watcher running. Press Ctrl+C to stop.');

  const signals: Array<NodeJS.Signals> = ['SIGINT', 'SIGTERM', 'SIGBREAK'];
  for (const signal of signals) {
    process.once(signal, () => {
      shutdown().catch((error) => {
        console.error('Failed to stop autosummary recovery watcher', error);
      });
    });
  }

  await shutdownPromise;
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if ((arg === '--summary' || arg === '-s') && argv[index + 1]) {
      parsed.summaryPath = argv[++index];
    } else if ((arg === '--census' || arg === '-c') && argv[index + 1]) {
      parsed.censusPath = argv[++index];
    } else if (arg === '--output-dir' && argv[index + 1]) {
      parsed.outputDir = argv[++index];
    } else if (arg === '--window-size' && argv[index + 1]) {
      parsed.windowSize = numericValue(argv[++index]);
    } else if (arg === '--command-window' && argv[index + 1]) {
      parsed.commandWindow = numericValue(argv[++index]);
    } else if (arg === '--command-limit' && argv[index + 1]) {
      parsed.commandLimit = numericValue(argv[++index]);
    } else if (arg === '--conversation-limit' && argv[index + 1]) {
      parsed.conversationLimit = numericValue(argv[++index]);
    }
  }
  return parsed;
}

function numericValue(input: string): number | undefined {
  const parsed = Number.parseInt(input, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}
