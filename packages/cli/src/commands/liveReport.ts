import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { generateLiveConversationReport, loadWorkspaceConfig, openDatabase } from '@chat-hindsight/core';

export interface LiveReportCommandOptions {
  workspaceRoot?: string;
}

interface ParsedArgs {
  sessionLimit?: number;
  latestLimit?: number;
  markdownPath?: string;
  jsonPath?: string;
  quiet?: boolean;
  errors: string[];
}

export async function liveReportCommand(argv: string[] = [], options: LiveReportCommandOptions = {}): Promise<void> {
  const parsed = parseArgs(argv);
  if (parsed.errors.length > 0) {
    parsed.errors.forEach((error) => console.error(error));
    printLiveReportHelp();
    process.exitCode = 1;
    return;
  }

  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const db = await openDatabase({ workspaceRoot });

  try {
    const report = generateLiveConversationReport({
      db,
      workspaceId: config.workspaceId,
      sessionLimit: parsed.sessionLimit,
      latestFailureLimit: parsed.latestLimit,
    });

    if (!parsed.quiet) {
      console.log(report.markdown);
      if (report.insights.active.length > 0) {
        console.log('');
        console.log(`Active insights (${report.insights.active.length}):`);
        for (const insight of report.insights.active) {
          const lastSeen = new Date(insight.lastTriggeredAt).toISOString();
          console.log(`- ${insight.id} [${insight.state}] ${insight.signature} · last ${lastSeen}`);
        }
      }
    }

    await persistOutputs(report, parsed, workspaceRoot);
  } finally {
    db.close();
  }
}

async function persistOutputs(report: ReturnType<typeof generateLiveConversationReport>, parsed: ParsedArgs, workspaceRoot: string) {
  const tasks: Promise<void>[] = [];
  if (parsed.markdownPath) {
    const target = resolveOutputPath(parsed.markdownPath, workspaceRoot, 'reports');
    tasks.push(writeFileWithDirs(target, report.markdown));
    console.log(`Markdown report written to ${target}`);
  }
  if (parsed.jsonPath) {
    const target = resolveOutputPath(parsed.jsonPath, workspaceRoot, 'reports');
    tasks.push(writeFileWithDirs(target, JSON.stringify(report, null, 2)));
    console.log(`JSON report written to ${target}`);
  }
  await Promise.all(tasks);
}

function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { errors: [] };
  const remaining = [...args];
  while (remaining.length > 0) {
    const token = remaining.shift()!;
    if (token === '--session-limit') {
      const value = remaining.shift();
      if (!value || Number.isNaN(Number(value))) {
        parsed.errors.push('--session-limit requires a numeric value');
        continue;
      }
      parsed.sessionLimit = Number(value);
      continue;
    }
    if (token === '--latest-limit') {
      const value = remaining.shift();
      if (!value || Number.isNaN(Number(value))) {
        parsed.errors.push('--latest-limit requires a numeric value');
        continue;
      }
      parsed.latestLimit = Number(value);
      continue;
    }
    if (token === '--markdown') {
      const value = remaining.shift();
      if (!value) {
        parsed.errors.push('--markdown requires a path');
        continue;
      }
      parsed.markdownPath = value;
      continue;
    }
    if (token === '--json') {
      const value = remaining.shift();
      if (!value) {
        parsed.errors.push('--json requires a path');
        continue;
      }
      parsed.jsonPath = value;
      continue;
    }
    if (token === '--quiet') {
      parsed.quiet = true;
      continue;
    }
    parsed.errors.push(`Unknown argument: ${token}`);
  }
  return parsed;
}

async function writeFileWithDirs(target: string, contents: string): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, contents, 'utf8');
}

function resolveOutputPath(inputPath: string, workspaceRoot: string, defaultFolder: string): string {
  if (path.isAbsolute(inputPath)) {
    return inputPath;
  }
  return path.join(workspaceRoot, defaultFolder, inputPath);
}

function printLiveReportHelp(): void {
  console.log('Usage: chat-hindsight live-report [options]');
  console.log('  --session-limit <n>   Limit number of recent sessions (default 5)');
  console.log('  --latest-limit <n>    Limit latest failure events (default 5)');
  console.log('  --markdown <path>     Write markdown report to path');
  console.log('  --json <path>         Write JSON report to path');
  console.log('  --quiet               Skip console output (useful with file outputs)');
}
