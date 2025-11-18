import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { ParsedPromptTurn, ParsedRequestMetric, ParsedTerminalInvocation } from '../types/copilot.js';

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
  undoStopCount: number;
  terminalInvocations: ClassifiedTerminalInvocation[];
  terminalFailureCount: number;
  terminalSuccessCount: number;
}

export interface ClassifiedTerminalInvocation {
  toolCallId?: string;
  toolId?: string;
  terminalCommandId?: string;
  commandLineOriginal?: string;
  commandLineEdited?: string;
  language?: string;
  autoApproveLabel?: string;
  terminalCommandUri?: string;
  exitCode?: number | null;
  outputFormat?: 'text' | 'html' | 'unknown';
  outputPreview?: string;
  outputTruncated?: boolean;
  isComplete?: boolean;
  isConfirmed?: boolean;
  status: 'succeeded' | 'failed' | 'unknown';
  failureSignals: string[];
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
      failure_reasons,
      terminal_invocations,
      undo_stop_count,
      terminal_failure_count,
      terminal_success_count,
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
      @failure_reasons,
      @terminal_invocations,
      @undo_stop_count,
      @terminal_failure_count,
      @terminal_success_count,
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
    const terminalSummary = summarizeTerminalInvocations(metric.terminalInvocations ?? []);
    const failureReasons = detectFailureReasons({
      responseKindCounts: metric.responseKindCounts,
      responseText,
      undoStopCount: metric.undoStopCount,
      terminalInvocations: terminalSummary.invocations,
    });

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
      failure_reasons: JSON.stringify(failureReasons),
      terminal_invocations: JSON.stringify(terminalSummary.invocations),
      undo_stop_count: metric.undoStopCount ?? 0,
      terminal_failure_count: terminalSummary.failureCount,
      terminal_success_count: terminalSummary.successCount,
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
      failureReasons,
      undoStopCount: metric.undoStopCount ?? 0,
      terminalInvocations: terminalSummary.invocations,
      terminalFailureCount: terminalSummary.failureCount,
      terminalSuccessCount: terminalSummary.successCount,
    });
  }

  return events;
}

export function deriveCommandSignature(commandText: string): string {
  const candidates: string[] = [];
  const addCandidate = (value: string | undefined) => {
    if (value && value.trim()) {
      candidates.push(value);
    }
  };

  addCandidate(extractFencedCommand(commandText));
  addCandidate(extractInlineCommand(commandText));
  addCandidate(extractSingleLineCommand(commandText));

  for (const candidate of extractCommandTexts(commandText)) {
    if (candidate && candidate.trim()) {
      candidates.push(candidate);
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    const normalized = normalizeCommand(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return '';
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

interface FailureDetectionContext {
  responseKindCounts?: Record<string, number>;
  responseText?: string;
  undoStopCount?: number;
  terminalInvocations?: ClassifiedTerminalInvocation[];
}

function detectFailureReasons(context: FailureDetectionContext): string[] {
  const reasons = new Set<string>();
  const undoCount = context.undoStopCount ?? context.responseKindCounts?.undoStop ?? 0;
  if ((undoCount ?? 0) > 0) {
    reasons.add('undoStop');
  }

  for (const invocation of context.terminalInvocations ?? []) {
    if (invocation.status === 'failed') {
      reasons.add('terminalOutput');
      for (const signal of invocation.failureSignals) {
        reasons.add(`terminal:${signal}`);
      }
    }
  }

  if (context.responseText && /\b(error|failed|unable|denied|timeout)\b/i.test(context.responseText)) {
    reasons.add('responseText');
  }

  return [...reasons];
}

export function makeMetricId(sessionId: string, requestId: string): string {
  return createHash('sha1').update(`${sessionId}:request:${requestId}`).digest('hex');
}

interface TerminalClassificationResult {
  invocations: ClassifiedTerminalInvocation[];
  failureCount: number;
  successCount: number;
}

function summarizeTerminalInvocations(invocations: ParsedTerminalInvocation[]): TerminalClassificationResult {
  if (!invocations || invocations.length === 0) {
    return { invocations: [], failureCount: 0, successCount: 0 } satisfies TerminalClassificationResult;
  }

  const classified: ClassifiedTerminalInvocation[] = [];
  let failures = 0;
  let successes = 0;

  for (const invocation of invocations) {
    const result = classifyTerminalInvocation(invocation);
    classified.push(result);
    if (result.status === 'failed') {
      failures += 1;
    } else if (result.status === 'succeeded') {
      successes += 1;
    }
  }

  return {
    invocations: classified,
    failureCount: failures,
    successCount: successes,
  } satisfies TerminalClassificationResult;
}

function classifyTerminalInvocation(invocation: ParsedTerminalInvocation): ClassifiedTerminalInvocation {
  const outputText = invocation.outputText ?? '';
  const signalSet = new Set<string>(collectTerminalFailureSignals(outputText));
  const exitCode = invocation.exitCode ?? undefined;

  let status: ClassifiedTerminalInvocation['status'] = 'unknown';
  if (typeof exitCode === 'number') {
    if (exitCode === 0) {
      status = signalSet.size > 0 ? 'failed' : 'succeeded';
    } else {
      signalSet.add(`exitCode(${exitCode})`);
      status = 'failed';
    }
  } else if (signalSet.size > 0) {
    status = 'failed';
  } else if (invocation.isComplete || invocation.isConfirmed) {
    status = 'succeeded';
  } else {
    status = 'unknown';
  }

  const failureSignals = [...signalSet];

  return {
    toolCallId: invocation.toolCallId,
    toolId: invocation.toolId,
    terminalCommandId: invocation.terminalCommandId,
    commandLineOriginal: invocation.commandLineOriginal,
    commandLineEdited: invocation.commandLineEdited,
    language: invocation.language,
    autoApproveLabel: invocation.autoApproveLabel,
    terminalCommandUri: invocation.terminalCommandUri,
    exitCode: exitCode ?? null,
    outputFormat: invocation.outputFormat,
    outputPreview: clipText(outputText, 2000),
    outputTruncated: invocation.outputTruncated,
    isComplete: invocation.isComplete,
    isConfirmed: invocation.isConfirmed,
    status,
    failureSignals,
  } satisfies ClassifiedTerminalInvocation;
}

function collectTerminalFailureSignals(output: string): string[] {
  if (!output) {
    return [];
  }

  const signals = new Set<string>();
  const lower = output.toLowerCase();

  const exitMatch = output.match(/exit code\s*[:=]\s*(-?\d+)/i);
  if (exitMatch) {
    const code = Number(exitMatch[1]);
    if (Number.isFinite(code) && code !== 0) {
      signals.add(`nonZeroExit(${code})`);
    }
  }

  if (/test run failed/i.test(output) || /failed to run/i.test(output)) {
    signals.add('testRunFailed');
  }
  if (/command not found/i.test(lower) || /is not recognized/i.test(lower)) {
    signals.add('commandNotFound');
  }
  if (/missing file specification/i.test(lower) || /no such file/i.test(lower)) {
    signals.add('missingFile');
  }
  if (/parsererror/i.test(lower) || /syntax error/i.test(lower) || /^at line:\d+/im.test(output)) {
    signals.add('parserError');
  }
  if (/exception/i.test(lower) || /traceback/i.test(lower)) {
    signals.add('exception');
  }
  if (/fatal:/i.test(output)) {
    signals.add('fatal');
  }
  if (/permission denied/i.test(lower)) {
    signals.add('permissionDenied');
  }
  if (/sigint|sigterm|killed by signal/i.test(lower) || /\^c/.test(output)) {
    signals.add('manualInterrupt');
  }
  if (/error:\s*(?!0x)/i.test(output)) {
    signals.add('error');
  }

  return [...signals];
}

function clipText(value: string, maxLength: number): string | undefined {
  if (!value) {
    return undefined;
  }
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}…`;
}
