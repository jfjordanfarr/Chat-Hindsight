import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  downloadAndUnzipVSCode,
  resolveCliPathFromVSCodeExecutablePath,
  runTests,
} from '@vscode/test-electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');

async function main() {
  const vscodeExecutablePath = await downloadAndUnzipVSCode(process.env.CHAT_HINDSIGHT_VSCODE_TAG);
  const cliPath = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
  const userDataDir = prepareUserDataDir();
  const extensionsDir = path.join(userDataDir, 'extensions');

  ensureDirectory(extensionsDir);
  if (process.env.CHAT_HINDSIGHT_SKIP_COPILOT !== 'true') {
    installMarketplaceExtension(cliPath, extensionsDir, userDataDir, 'GitHub.copilot');
    installMarketplaceExtension(cliPath, extensionsDir, userDataDir, 'GitHub.copilot-chat');
  }

  const extensionDevelopmentPath = path.resolve(repoRoot, 'packages', 'vscode-extension');
  const extensionTestsPath = path.resolve(__dirname, 'suite', 'index.js');
  const workspacePath = repoRoot;

  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath,
    extensionTestsPath,
    extensionTestsEnv: {
      CHAT_HINDSIGHT_DISABLE_INGEST: 'true',
    },
    launchArgs: [workspacePath, '--user-data-dir', userDataDir, '--extensions-dir', extensionsDir, '--disable-extensions=false'],
  });
}

function prepareUserDataDir(): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-hindsight-vscode-tests-'));
  const seedProfile = process.env.CHAT_HINDSIGHT_COPILOT_PROFILE;
  if (seedProfile && fs.existsSync(seedProfile)) {
    copyRecursive(seedProfile, tempDir);
  }
  return tempDir;
}

function installMarketplaceExtension(cliPath: string, extensionsDir: string, userDataDir: string, identifier: string) {
  const result = spawnSync(
    cliPath,
    ['--extensions-dir', extensionsDir, '--user-data-dir', userDataDir, '--install-extension', identifier, '--force'],
    { stdio: 'inherit' }
  );
  if (result.status !== 0) {
    if (process.env.CHAT_HINDSIGHT_REQUIRE_COPILOT === 'true') {
      throw new Error(`Failed to install VS Code extension ${identifier}`);
    }
    console.warn(`Warning: Unable to install ${identifier}. Continuing without it.`);
  }
}

function ensureDirectory(target: string) {
  if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
  }
}

function copyRecursive(source: string, destination: string) {
  const stats = fs.statSync(source);
  if (stats.isDirectory()) {
    ensureDirectory(destination);
    for (const entry of fs.readdirSync(source)) {
      copyRecursive(path.join(source, entry), path.join(destination, entry));
    }
  } else {
    fs.copyFileSync(source, destination);
  }
}

main().catch((error) => {
  console.error('Failed to run VS Code extension tests:', error);
  process.exit(1);
});
