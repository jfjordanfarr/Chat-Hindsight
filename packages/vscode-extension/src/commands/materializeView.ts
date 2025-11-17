import * as vscode from 'vscode';
import {
  ViewDefinitionStore,
  loadWorkspaceConfig,
  materializeView,
  openDatabase,
  type ViewDefinitionRecord,
} from '@chat-hindsight/core';

export function registerMaterializeViewCommand(context: vscode.ExtensionContext): void {
  const disposable = vscode.commands.registerCommand('chat-hindsight.materializeView', async () => {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      void vscode.window.showErrorMessage('Open a workspace folder to materialize views.');
      return;
    }

    const db = await openDatabase({ workspaceRoot });
    try {
      const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
      const store = new ViewDefinitionStore({ db, workspaceId: config.workspaceId, workspaceRoot, config });
      store.syncFromConfig(config.views);
      const definitions = store.list();
      if (definitions.length === 0) {
        void vscode.window.showInformationMessage('No view definitions found in chat-hindsight.config.jsonc.');
        return;
      }

      const selection = await selectView(definitions);
      if (!selection) {
        return;
      }

      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Materializing ${selection.name}`,
        },
        async () =>
          materializeView({
            db,
            workspaceRoot,
            config,
            viewId: selection.id,
          })
      );

      if (!selection.persist) {
        await vscode.env.clipboard.writeText(result.content);
      }

      const actions: string[] = [];
      if (result.absolutePath) {
        actions.push('Open Artifact');
      }
      actions.push('Copy Content');
      const message = selection.persist
        ? `Materialized ${selection.name}. Saved to ${result.artifactPath}.`
        : `Materialized ${selection.name}. Persistence disabled; content copied to clipboard.`;
      const choice = await vscode.window.showInformationMessage(message, ...actions);
      if (choice === 'Open Artifact' && result.absolutePath) {
        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(result.absolutePath));
        await vscode.window.showTextDocument(document, { preview: false });
      } else if (choice === 'Copy Content') {
        await vscode.env.clipboard.writeText(result.content);
      }
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to materialize view: ${(error as Error).message}`);
    } finally {
      db.close();
    }
  });

  context.subscriptions.push(disposable);
}

async function selectView(definitions: ViewDefinitionRecord[]): Promise<ViewDefinitionRecord | undefined> {
  const items = definitions.map((view) => ({
    label: view.name,
    description: `${view.focus} · ${view.outputFormat}`,
    detail: view.destination,
    view,
  }));
  const selection = await vscode.window.showQuickPick(items, {
    placeHolder: 'Select a view to materialize',
  });
  return selection?.view;
}
