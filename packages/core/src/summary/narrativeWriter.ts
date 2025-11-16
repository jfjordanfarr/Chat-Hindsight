import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import type { NarrativeWindowPlan } from './windowPlanner.js';

export interface SessionSummaryContext {
  sessionId: string;
  sessionTitle?: string;
  responderUsername: string;
  creationDate: number;
  lastMessageDate: number;
  checksum: string;
  windows: NarrativeWindowPlan[];
}

export interface NarrativeWriterOptions {
  workspaceRoot: string;
  config: WorkspaceConfig;
}

export interface SessionSummaryResult {
  content: string;
  checksum: string;
  absolutePath?: string;
  relativePath?: string;
  persisted: boolean;
}

export async function writeSessionSummary(
  context: SessionSummaryContext,
  options: NarrativeWriterOptions
): Promise<SessionSummaryResult> {
  const summaryContent = buildSummaryContent(context);
  const contentChecksum = hashText(summaryContent);
  const persistenceConfig = options.config.persistence.sessionSummaries;

  if (!persistenceConfig.enabled) {
    return {
      content: summaryContent,
      checksum: contentChecksum,
      persisted: false,
    };
  }

  const destinationDir = resolveDestination(options.workspaceRoot, persistenceConfig.destination);
  const fileName = formatSummaryFileName(
    options.config.artifactNaming.sessionSummaryPattern,
    context.sessionId,
    context.creationDate
  );
  const absolutePath = path.join(destinationDir, fileName);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, summaryContent, 'utf8');

  return {
    content: summaryContent,
    checksum: contentChecksum,
    absolutePath,
    relativePath: path.relative(options.workspaceRoot, absolutePath),
    persisted: true,
  };
}

function buildSummaryContent(context: SessionSummaryContext): string {
  const headerTitle = context.sessionTitle ?? context.sessionId;
  const lines: string[] = [];
  lines.push(`# Session Summary — ${headerTitle}`);
  lines.push('');
  lines.push(`- Session ID: ${context.sessionId}`);
  lines.push(`- Responder: ${context.responderUsername}`);
  lines.push(`- Created: ${new Date(context.creationDate).toISOString()}`);
  lines.push(`- Last Message: ${new Date(context.lastMessageDate).toISOString()}`);
  lines.push(`- Window Count: ${context.windows.length}`);
  lines.push('');
  lines.push('## Conversation Windows');
  lines.push('');

  context.windows.forEach((window) => {
    lines.push(window.summaryMarkdown);
    lines.push('');
  });

  lines.push('---');
  lines.push(
    `Generated from session ${context.sessionId} at ${new Date(context.lastMessageDate).toISOString()} • Source checksum: ${context.checksum}`
  );
  return lines.join('\n');
}

function resolveDestination(workspaceRoot: string, destination: string) {
  return path.isAbsolute(destination) ? destination : path.join(workspaceRoot, destination);
}

function formatSummaryFileName(pattern: string, sessionId: string, creationDate: number): string {
  const date = new Date(creationDate);
  const replacements: [string, string][] = [
    ['session-id', sanitizeSessionId(sessionId)],
    ['YYYY', String(date.getUTCFullYear())],
    ['MM', pad(date.getUTCMonth() + 1)],
    ['DD', pad(date.getUTCDate())],
    ['HH', pad(date.getUTCHours())],
    ['mm', pad(date.getUTCMinutes())],
    ['ss', pad(date.getUTCSeconds())],
    ['SSS', String(date.getUTCMilliseconds()).padStart(3, '0')],
  ];

  let formatted = pattern;
  for (const [token, value] of replacements) {
    formatted = formatted.replace(token, value);
  }
  return formatted;
}

function sanitizeSessionId(sessionId: string) {
  return sessionId.replace(/[^a-zA-Z0-9_-]+/g, '-');
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function hashText(text: string) {
  return createHash('sha256').update(text).digest('hex');
}
