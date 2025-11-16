import * as vscode from 'vscode';
import { IngestController } from './watcher/ingestController.js';

let ingestController: IngestController | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  ingestController = new IngestController(context);
  context.subscriptions.push(ingestController);
  await ingestController.activate();
}

export async function deactivate(): Promise<void> {
  await ingestController?.shutdown();
}
