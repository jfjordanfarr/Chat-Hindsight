import path from 'node:path';
import * as vscode from 'vscode';
import {
  createIngestWatcher,
  loadWorkspaceConfig,
  openDatabase,
  evaluateRepeatedFailureInsights,
  type IngestWatcherController,
} from '@chat-hindsight/core';
import { InsightDiagnosticsProvider } from '../insights/diagnosticsProvider.js';
import { ChatParticipantHook } from '../insights/chatParticipantHook.js';

export class IngestController implements vscode.Disposable {
  private readonly statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  private readonly output = vscode.window.createOutputChannel('Chat Hindsight');
  private readonly activeSessions = new Set<string>();
  private watcher?: IngestWatcherController;
  private db?: Awaited<ReturnType<typeof openDatabase>>;
  private shutdownPromise?: Promise<void>;
  private diagnostics?: InsightDiagnosticsProvider;
  private chatParticipant?: ChatParticipantHook;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.statusItem.text = 'Chat Hindsight: initializing…';
    this.statusItem.tooltip = 'Starting Chat Hindsight ingest watcher';
    this.statusItem.show();
  }

  async activate(): Promise<void> {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
      this.log('warn', 'No workspace is open. Chat Hindsight watcher is idle.');
      this.statusItem.text = 'Chat Hindsight: no workspace';
      this.statusItem.tooltip = 'Open a folder to enable automatic ingestion';
      return;
    }

    const workspaceRoot = workspaceFolder.uri.fsPath;
    try {
      const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
      this.db = await openDatabase({ workspaceRoot });
      this.diagnostics = new InsightDiagnosticsProvider(workspaceRoot);
      this.chatParticipant = new ChatParticipantHook({ db: this.db, workspaceId: config.workspaceId });
      this.watcher = await createIngestWatcher({
        workspaceRoot,
        config,
        db: this.db,
        logger: this.createLogger(),
        callbacks: {
          onReady: (info) => {
            this.log('info', `Watching ${info.chatSessionsPath} (hash ${info.workspaceStorageHash}).`);
            this.updateStatus('idle');
          },
          onSessionQueued: (event) => {
            this.log('info', `Queued ${this.formatLabel(event.sessionPath)}.`);
          },
          onSessionStarted: (event) => {
            this.activeSessions.add(event.sessionPath);
            this.updateStatus('active');
            this.log('info', `Ingesting ${this.formatLabel(event.sessionPath)}…`);
          },
          onSessionCompleted: (event) => {
            this.activeSessions.delete(event.sessionPath);
            this.updateStatus();
            this.log(
              'info',
              `Completed ${this.formatLabel(event.sessionPath)} → ${event.result.summaryPath ?? 'n/a'} (${event.result.windowCount} windows).`
            );
            if (this.db) {
              const insights = evaluateRepeatedFailureInsights({ db: this.db, workspaceId: config.workspaceId, config });
              if (insights.length > 0) {
                this.log('info', `Repeated failure insights refreshed (${insights.length} active).`);
              }
              this.diagnostics?.publish(insights);
            } else {
              this.diagnostics?.clear();
            }
          },
          onSessionSkipped: (event) => {
            this.activeSessions.delete(event.sessionPath);
            this.updateStatus();
            this.log('debug', `Skipped ${this.formatLabel(event.sessionPath)} (${event.reason}).`);
          },
          onSessionError: (event) => {
            if (event.sessionPath) {
              this.activeSessions.delete(event.sessionPath);
            }
            this.updateStatus('error');
            this.log('error', `Error while processing ${this.formatLabel(event.sessionPath)}:`, event.error);
            void vscode.window.showErrorMessage('Chat Hindsight failed to ingest a Copilot session. See output for details.');
          },
        },
      });

      await this.watcher.start();
      this.context.subscriptions.push(this.statusItem, this.output, this.diagnostics, this.chatParticipant);
    } catch (error) {
      this.updateStatus('error');
      this.log('error', 'Failed to start Chat Hindsight watcher:', error);
      void vscode.window.showErrorMessage('Chat Hindsight failed to start the ingest watcher. See output for details.');
      throw error;
    }
  }

  dispose(): void {
    void this.shutdown();
  }

  async shutdown(): Promise<void> {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }
    this.shutdownPromise = (async () => {
      try {
        await this.watcher?.stop();
      } finally {
        this.db?.close();
        this.diagnostics?.dispose();
        this.chatParticipant?.dispose();
        this.statusItem.dispose();
        this.output.dispose();
      }
    })();
    return this.shutdownPromise;
  }

  private updateStatus(state?: 'idle' | 'active' | 'error') {
    const effectiveState = state ?? (this.activeSessions.size > 0 ? 'active' : 'idle');
    if (effectiveState === 'error') {
      this.statusItem.text = '$(alert) Chat Hindsight';
      this.statusItem.tooltip = 'Watcher encountered an error. Check the output channel for details.';
    } else if (effectiveState === 'active') {
      this.statusItem.text = `$(sync~spin) Chat Hindsight (${this.activeSessions.size})`;
      this.statusItem.tooltip = `Ingesting ${this.activeSessions.size} Copilot session(s)`;
    } else {
      this.statusItem.text = '$(check) Chat Hindsight';
      this.statusItem.tooltip = 'Watching Copilot chatSessions for new activity';
    }
    this.statusItem.show();
  }

  private createLogger() {
    return {
      info: (...args: unknown[]) => this.log('info', ...args),
      warn: (...args: unknown[]) => this.log('warn', ...args),
      error: (...args: unknown[]) => this.log('error', ...args),
      debug: (...args: unknown[]) => this.log('debug', ...args),
    } satisfies Pick<Console, 'info' | 'warn' | 'error' | 'debug'>;
  }

  private log(level: 'info' | 'warn' | 'error' | 'debug', ...args: unknown[]) {
    const timestamp = new Date().toISOString();
    const rendered = args.map((arg) => this.render(arg)).join(' ');
    this.output.appendLine(`[${timestamp}] [${level}] ${rendered}`);
  }

  private render(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value instanceof Error) {
      return `${value.message}\n${value.stack ?? ''}`.trim();
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private formatLabel(sessionPath: string): string {
    if (!sessionPath) {
      return 'watcher';
    }
    return path.basename(sessionPath);
  }
}
