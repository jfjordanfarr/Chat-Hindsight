import { ParsedCopilotSession, ParsedPromptTurn, ParsedRequestMetric, ParsedTerminalInvocation } from '../types/copilot.js';

export interface NormalizedTurnSpan {
  turnIndex: number;
  role: ParsedPromptTurn['role'];
  startLine: number;
  endLine: number;
  requestId?: string;
}

export interface NormalizedTranscript {
  sessionId: string;
  sessionTitle?: string;
  creationDate: number;
  lastMessageDate: number;
  sourcePath: string;
  sourceType: 'raw-json';
  lines: string[];
  turnSpans: NormalizedTurnSpan[];
  metrics: ParsedRequestMetric[];
  responseKindCounts: Record<string, number>;
  todoSnapshotCount: number;
  metricByUserTurnIndex: Map<number, ParsedRequestMetric>;
  metricByAssistantTurnIndex: Map<number, ParsedRequestMetric>;
}

export interface NormalizedCommandEntry {
  lineNumber: number;
  turnIndex: number;
  requestId?: string;
  command: string;
  exitCode?: number | null;
  status: 'success' | 'failure' | 'unknown';
  statusSource?: 'exit-code' | 'output-text' | 'transcript' | 'unknown';
  statusConfidence?: 'high' | 'medium' | 'low';
  statusReason?: string;
  isComplete?: boolean;
  isConfirmed?: boolean;
  outputPreview?: string;
  outputFormat?: 'text' | 'html' | 'unknown';
  outputTruncated?: boolean;
  toolCallId?: string;
  toolId?: string;
  terminalCommandId?: string;
  autoApproveLabel?: string;
}

export function normalizeSessionToTranscript(session: ParsedCopilotSession, sourcePath: string): NormalizedTranscript {
  const lines: string[] = [];
  const turnSpans: NormalizedTurnSpan[] = [];
  const metricByUserTurnIndex = new Map<number, ParsedRequestMetric>();
  const metricByAssistantTurnIndex = new Map<number, ParsedRequestMetric>();

  for (const metric of session.metrics) {
    metricByUserTurnIndex.set(metric.turnIndex, metric);
    metricByAssistantTurnIndex.set(metric.turnIndex + 1, metric);
  }

  let lineNumber = 1;
  for (const turn of session.promptTurns) {
    const rendered = renderTurnLines(turn);
    const startLine = lineNumber;

    for (const renderedLine of rendered) {
      lines.push(renderedLine);
      lineNumber += 1;
    }

    const endLine = lineNumber - 1;
    const associatedMetric =
      turn.role === 'user'
        ? metricByUserTurnIndex.get(turn.turnIndex)
        : metricByAssistantTurnIndex.get(turn.turnIndex);

    turnSpans.push({
      turnIndex: turn.turnIndex,
      role: turn.role,
      startLine,
      endLine,
      requestId: associatedMetric?.requestId,
    });
  }

  return {
    sessionId: session.sessionId,
    sessionTitle: session.sessionTitle,
    creationDate: session.creationDate,
    lastMessageDate: session.lastMessageDate,
    sourcePath,
    sourceType: 'raw-json',
    lines,
    turnSpans,
    metrics: session.metrics,
    responseKindCounts: session.responseKindCounts,
    todoSnapshotCount: session.todoSnapshotCount,
    metricByUserTurnIndex,
    metricByAssistantTurnIndex,
  } satisfies NormalizedTranscript;
}

export function extractRecentCommandsFromMetrics(
  transcript: NormalizedTranscript,
  {
    cutoffLine = Number.POSITIVE_INFINITY,
    windowSize = Number.POSITIVE_INFINITY,
    limit,
  }: { cutoffLine?: number; windowSize?: number; limit?: number } = {}
): NormalizedCommandEntry[] {
  const assistantSpanByTurn = new Map<number, NormalizedTurnSpan>();
  for (const span of transcript.turnSpans) {
    if (span.role === 'copilot') {
      assistantSpanByTurn.set(span.turnIndex, span);
    }
  }

  const entries: NormalizedCommandEntry[] = [];

  for (const metric of transcript.metrics) {
    const assistantSpan = assistantSpanByTurn.get(metric.turnIndex + 1);
    if (!assistantSpan) {
      continue;
    }

    const lineNumber = assistantSpan.startLine;
    if (lineNumber >= cutoffLine) {
      continue;
    }
    if (lineNumber < cutoffLine - windowSize) {
      continue;
    }

    const invocationMap = buildInvocationMap(metric.terminalInvocations ?? []);

    for (const rawCommand of metric.commandLines ?? []) {
      const command = rawCommand.trim();
      if (!command) {
        continue;
      }

      const invocation = invocationMap.get(command)?.shift();
      const entry = buildCommandEntry({
        lineNumber,
        turnIndex: assistantSpan.turnIndex,
        requestId: metric.requestId,
        command,
        invocation,
      });

      entries.push(entry);
      if (limit && entries.length >= limit) {
        return entries;
      }
    }
  }

  return entries;
}

function renderTurnLines(turn: ParsedPromptTurn): string[] {
  const speaker = turn.role === 'user' ? 'User' : 'GitHub Copilot';
  const raw = typeof turn.text === 'string' ? turn.text : '';
  const split = raw ? raw.split(/\r?\n/) : [''];
  const first = split[0] ?? '';
  const remainder = split.slice(1);
  const rendered: string[] = [];
  rendered.push(first ? `${speaker}: ${first}` : `${speaker}:`);
  for (const line of remainder) {
    rendered.push(line);
  }
  return rendered;
}

function buildInvocationMap(invocations: ParsedTerminalInvocation[]): Map<string, ParsedTerminalInvocation[]> {
  const map = new Map<string, ParsedTerminalInvocation[]>();
  for (const invocation of invocations) {
    const key = selectCommandKey(invocation);
    if (!key) {
      continue;
    }
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key)!.push(invocation);
  }
  return map;
}

function selectCommandKey(invocation: ParsedTerminalInvocation): string | undefined {
  const original = invocation.commandLineOriginal?.trim();
  if (original) {
    return original;
  }
  const edited = invocation.commandLineEdited?.trim();
  if (edited) {
    return edited;
  }
  return undefined;
}

function buildCommandEntry(
  details: {
    lineNumber: number;
    turnIndex: number;
    requestId?: string;
    command: string;
    invocation?: ParsedTerminalInvocation;
  }
): NormalizedCommandEntry {
  const exitCode = details.invocation?.exitCode;
  const status = deriveStatus(exitCode);
  const hasExitCode = exitCode !== undefined && exitCode !== null;
  const statusSource = hasExitCode ? 'exit-code' : 'unknown';
  const statusReason = hasExitCode ? `exit ${exitCode}` : undefined;
  return {
    lineNumber: details.lineNumber,
    turnIndex: details.turnIndex,
    requestId: details.requestId,
    command: details.command,
    exitCode,
    status,
    statusSource,
    statusConfidence: statusSource === 'exit-code' ? 'high' : undefined,
    statusReason,
    isComplete: details.invocation?.isComplete,
    isConfirmed: details.invocation?.isConfirmed,
    outputPreview: deriveOutputPreview(details.invocation?.outputText),
    outputFormat: details.invocation?.outputFormat,
    outputTruncated: details.invocation?.outputTruncated,
    toolCallId: details.invocation?.toolCallId,
    toolId: details.invocation?.toolId,
    terminalCommandId: details.invocation?.terminalCommandId,
    autoApproveLabel: details.invocation?.autoApproveLabel,
  } satisfies NormalizedCommandEntry;
}

function deriveStatus(exitCode: number | null | undefined): NormalizedCommandEntry['status'] {
  if (exitCode === undefined || exitCode === null) {
    return 'unknown';
  }
  return exitCode === 0 ? 'success' : 'failure';
}

function deriveOutputPreview(raw?: string): string | undefined {
  if (!raw) {
    return undefined;
  }
  if (raw.length <= 400) {
    return raw;
  }
  return `${raw.slice(0, 400)}…`;
}
