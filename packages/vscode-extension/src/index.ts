import * as vscode from 'vscode';
import { IngestController } from './watcher/ingestController.js';
import { registerMaterializeViewCommand } from './commands/materializeView.js';

let ingestController: IngestController | undefined;
const disableIngest = process.env.CHAT_HINDSIGHT_DISABLE_INGEST === 'true';
if (disableIngest) {
  console.log('Chat Hindsight extension: ingest watcher disabled for this session.');
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!disableIngest) {
    ingestController = new IngestController(context);
    context.subscriptions.push(ingestController);
    await ingestController.activate();
  }
  registerMaterializeViewCommand(context);
}

export async function deactivate(): Promise<void> {
  await ingestController?.shutdown();
}
