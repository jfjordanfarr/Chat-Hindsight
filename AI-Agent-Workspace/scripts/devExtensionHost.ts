import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const extensionPath = path.join(repoRoot, 'packages', 'vscode-extension');
const testsPath = path.join(extensionPath, 'dist', 'test');

if (!fs.existsSync(extensionPath)) {
  console.error('Unable to locate packages/vscode-extension. Did you clone the repo correctly?');
  process.exit(1);
}

const preferredBinaries: string[] = [];
if (process.env.CHAT_HINDSIGHT_CODE_BIN) {
  preferredBinaries.push(process.env.CHAT_HINDSIGHT_CODE_BIN);
}
preferredBinaries.push('code-insiders', 'code');

const extraArgs = process.argv.slice(2);
const baseArgs = [
  `--extensionDevelopmentPath=${extensionPath}`,
  `--extensionTestsPath=${testsPath}`,
  '--new-window'
];

function launch(binary: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [...baseArgs, ...extraArgs], {
      stdio: 'inherit',
      shell: process.platform === 'win32'
    });

    child.on('error', (error) => reject(error));
    child.on('exit', (code) => resolve(code ?? 0));
  });
}

async function main() {
  for (const bin of preferredBinaries) {
    try {
      const code = await launch(bin);
      process.exit(code);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        continue;
      }
      console.error(`Failed to launch ${bin}:`, error);
      process.exit(1);
    }
  }
  console.error('Could not find VS Code executable (code-insiders/code). Set CHAT_HINDSIGHT_CODE_BIN to override.');
  process.exit(1);
}

main().catch((error) => {
  console.error('Unexpected error launching extension host:', error);
  process.exit(1);
});
