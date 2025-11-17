import assert from 'node:assert';
import * as vscode from 'vscode';

suite('Chat Hindsight extension', () => {
  test('registers materialize view command', async () => {
    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes('chat-hindsight.materializeView'), 'materialize command not registered');
  });

  test('materialize command can be invoked headlessly', async () => {
    const quickPick = overrideWindow('showQuickPick', async (items) => items[0]);
    const progress = overrideWindow('withProgress', async (_options, task) => task({ report() {} }));
    const info = overrideWindow('showInformationMessage', async () => undefined);
    const clipboard = overrideClipboard(async () => undefined);

    try {
      await vscode.commands.executeCommand('chat-hindsight.materializeView');
    } finally {
      quickPick();
      progress();
      info();
      clipboard();
    }
  });
});

function overrideWindow(key, impl) {
  const original = vscode.window[key];
  vscode.window[key] = impl;
  return () => {
    vscode.window[key] = original;
  };
}

function overrideClipboard(impl) {
  const original = vscode.env.clipboard.writeText;
  vscode.env.clipboard.writeText = impl;
  return () => {
    vscode.env.clipboard.writeText = original;
  };
}
