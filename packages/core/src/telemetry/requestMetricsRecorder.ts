import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { ParsedPromptTurn, ParsedRequestMetric } from '../types/copilot.js';

export interface RecordRequestMetricsOptions {
  db: Database.Database;
  sessionId: string;
  metrics: ParsedRequestMetric[];
  promptTurns: ParsedPromptTurn[];
  defaultTimestamp: number;
}

export interface RequestTelemetryEvent {
  id: string;
  sessionId: string;
  requestId: string;
  turnIndex: number;
  commandText: string;
  commandSignature: string;
  responseText: string;
  responseKindCounts: Record<string, number>;
  occurredAt: number;
  failureReasons: string[];
}

export function recordRequestMetrics(options: RecordRequestMetricsOptions): RequestTelemetryEvent[] {
  const { db, sessionId, metrics, promptTurns, defaultTimestamp } = options;
  const insert = db.prepare(`
    INSERT INTO request_metrics (
      id,
      session_id,
      request_id,
      turn_index,
      response_kind_counts,
      first_response_keys,
      message_part_keys,
      message_part_kinds,
      variable_kinds,
      tool_names,
      todo_snapshot_count,
      command_lines,
      created_at
    ) VALUES (
      @id,
      @session_id,
      @request_id,
      @turn_index,
      @response_kind_counts,
      @first_response_keys,
      @message_part_keys,
      @message_part_kinds,
      @variable_kinds,
      @tool_names,
      @todo_snapshot_count,
      @command_lines,
      @created_at
    )
  `);

  const turnIndexMap = new Map<number, ParsedPromptTurn>();
  for (const turn of promptTurns) {
    turnIndexMap.set(turn.turnIndex, turn);
  }

  const events: RequestTelemetryEvent[] = [];
  for (const metric of metrics) {
    const metricId = makeMetricId(sessionId, metric.requestId);
    const userTurn = turnIndexMap.get(metric.turnIndex);
    const copilotTurn = turnIndexMap.get(metric.turnIndex + 1);
    const commandText = (userTurn?.text ?? '').trim();
    const responseText = (copilotTurn?.text ?? '').trim();
    const occurredAt = userTurn?.timestamp ?? defaultTimestamp;

    insert.run({
      id: metricId,
      session_id: sessionId,
      request_id: metric.requestId,
      turn_index: metric.turnIndex,
      response_kind_counts: JSON.stringify(metric.responseKindCounts ?? {}),
      first_response_keys: JSON.stringify(metric.firstResponseKeys ?? {}),
      message_part_keys: JSON.stringify(metric.messagePartKeys ?? []),
      message_part_kinds: JSON.stringify(metric.messagePartKinds ?? []),
      variable_kinds: JSON.stringify(metric.variableKinds ?? []),
      tool_names: JSON.stringify(metric.toolNames ?? []),
      todo_snapshot_count: metric.todoSnapshotCount ?? 0,
      command_lines: JSON.stringify(metric.commandLines ?? []),
      created_at: occurredAt,
    });

    events.push({
      id: metricId,
      sessionId,
      requestId: metric.requestId,
      turnIndex: metric.turnIndex,
      commandText,
      commandSignature: deriveCommandSignature(commandText),
      responseText,
      responseKindCounts: metric.responseKindCounts ?? {},
      occurredAt,
      failureReasons: detectFailureReasons(metric.responseKindCounts, responseText),
    });
  }

  return events;
}

export function deriveCommandSignature(commandText: string): string {
  const fenced = extractFencedCommand(commandText);
  if (fenced) {
    return normalizeCommand(fenced);
  }

  const inline = extractInlineCommand(commandText);
  if (inline) {
    return normalizeCommand(inline);
  }

  const firstLine = extractSingleLineCommand(commandText);
  if (!firstLine) {
    return '';
  }

  return normalizeCommand(firstLine);
}

export function extractCommandTexts(commandText: string): string[] {
  if (!commandText) {
    return [];
  }
  const results = new Set<string>();
  const ranMatches = commandText.matchAll(/^[ \t]*Ran terminal command:\s*(.+)$/gim);
  for (const match of ranMatches) {
    if (match[1]) {
      results.add(match[1].trim());
    }
  }

  const colonMatches = commandText.matchAll(/:\s*([^\r\n]+)/g);
  for (const match of colonMatches) {
    const candidate = match[1]?.trim();
    if (candidate && isLikelyCommandLine(candidate)) {
      results.add(candidate);
    }
  }

  const fenced = extractFencedCommand(commandText);
  if (fenced) {
    results.add(fenced);
  }

  const inline = extractInlineCommand(commandText);
  if (inline) {
    results.add(inline);
  }

  const single = extractSingleLineCommand(commandText);
  if (single) {
    results.add(single);
  }

  return [...results];
}

function extractFencedCommand(commandText: string): string | undefined {
  if (!commandText) return undefined;
  const fenceMatch = commandText.match(/```[^\n]*\n([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1]) {
    const candidate = selectCommandLikeLine(fenceMatch[1]);
    if (candidate) {
      return candidate;
    }
  }

  const simpleFence = commandText.match(/```([\s\S]*?)```/);
  if (simpleFence && simpleFence[1]) {
    const candidate = selectCommandLikeLine(simpleFence[1]);
    if (candidate) {
      return candidate;
    }
  }
  return undefined;
}

function selectCommandLikeLine(block: string): string | undefined {
  const lines = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (isLikelyCommandLine(line) || isInlineCommandCandidate(line)) {
      return line;
    }
  }
  return undefined;
}

function extractInlineCommand(commandText: string): string | undefined {
  if (!commandText) return undefined;
  const inline = commandText.match(/`([^`]+)`/);
  if (inline && inline[1]) {
    const candidate = inline[1].trim();
    if (isInlineCommandCandidate(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function extractSingleLineCommand(commandText: string): string | undefined {
  if (!commandText) return undefined;
  const trimmed = commandText.trim();
  if (!isLikelyCommandLine(trimmed)) {
    return undefined;
  }
  const [firstLine] = trimmed.split(/\r?\n/);
  return firstLine;
}

function isLikelyCommandLine(text: string): boolean {
  if (!text) return false;
  const normalized = text.toLowerCase();
  const promptPrefixes = ['$', '% ', '(base)', '(venv)', '(py)', 'ps ', 'pwsh ', 'cmd>'] as const;
  if (promptPrefixes.some((prefix) => normalized.startsWith(prefix))) {
    return true;
  }
  if (normalized.startsWith('# ')) {
    return true;
  }
  if (/^[a-z]:\\/i.test(text)) {
    return true;
  }
  const cliPrefixes = [
    'npm ',
    'npx ',
    'pnpm ',
    'yarn ',
    'bun ',
    'node ',
    'uv ',
    'python ',
    'pip ',
    'pipx ',
    'git ',
    'go ',
    'cargo ',
    'gradle ',
    'mvn ',
    'dotnet ',
    'tsx ',
    'powershell ',
    'pwsh ',
    'cd ',
    'chdir ',
    'pushd ',
    'popd ',
    'set-location ',
  ];
  return cliPrefixes.some((prefix) => normalized.startsWith(prefix));
}

function isInlineCommandCandidate(value: string): boolean {
  if (!value) {
    return false;
  }
  if (/\s/.test(value)) {
    return true;
  }
  const simpleCommands = new Set([
    'ls',
    'pwd',
    'cd',
    'dir',
    'make',
    'npm',
    'git',
    'uv',
    'ps',
    'pwsh',
    'node',
    'python',
    'pip',
    'curl',
    'sudo',
    'cat',
  ]);
  return simpleCommands.has(value.toLowerCase());
}

function normalizeCommand(command: string): string {
  const condensed = command.replace(/\s+/g, ' ').trim();
  if (!condensed) {
    return '';
  }
  const stripped = stripLeadingDirectoryChanges(condensed);
  const normalized = stripped.replace(/\s+/g, ' ').trim().toLowerCase();
  if (normalized.length > 0) {
    return normalized;
  }
  return condensed.toLowerCase();
}

function stripLeadingDirectoryChanges(command: string): string {
  let text = command.trim();
  const dirChangePattern = /^(?:cd|chdir|pushd|popd|set-location)\b[^;&|\r\n]*/i;
  let guard = 0;
  while (guard < 10) {
    const match = text.match(dirChangePattern);
    if (!match) {
      break;
    }
    const remainder = text.slice(match[0].length);
    const separatorMatch = remainder.match(/^\s*(?:&&|&|\|\||;)\s*/);
    const newlineMatch = remainder.match(/^\s*\r?\n+/);
    if (separatorMatch) {
      text = remainder.slice(separatorMatch[0].length).trim();
      guard += 1;
      continue;
    }
    if (newlineMatch) {
      text = remainder.slice(newlineMatch[0].length).trim();
      guard += 1;
      continue;
    }
    break;
  }
  return text.trim();
}

export function detectFailureReasons(
  responseKindCounts: Record<string, number> | undefined,
  responseText: string
): string[] {
  const reasons: string[] = [];
  if ((responseKindCounts?.undoStop ?? 0) > 0) {
    reasons.push('undoStop');
  }
  if (/\b(error|failed|unable|denied|timeout)\b/i.test(responseText)) {
    reasons.push('responseText');
  }
  return reasons;
}

export function makeMetricId(sessionId: string, requestId: string): string {
  return createHash('sha1').update(`${sessionId}:request:${requestId}`).digest('hex');
}
