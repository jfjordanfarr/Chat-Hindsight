import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  ParsedCopilotSession,
  ParsedPromptTurn,
  ParsedRequestMetric,
  ParsedTerminalInvocation,
} from '../types/copilot.js';

interface RawCopilotSession {
  version: number;
  responderUsername: string;
  initialLocation: string;
  customTitle?: string;
  requests: RawCopilotRequest[];
  sessionId: string;
  creationDate: number;
  lastMessageDate: number;
}

interface RawCopilotRequest {
  id?: string;
  requestId?: string;
  timestamp?: string;
  message?: {
    role?: string;
    parts?: Array<Record<string, unknown>>;
  };
  variableData?: {
    variables?: Array<{ kind?: string | null } & Record<string, unknown>>;
  };
  response?: Array<{ kind?: string; toolName?: string; [key: string]: unknown }>;
  todoSnapshots?: unknown[];
}

export interface ParseSessionResult extends ParsedCopilotSession {
  checksum: string;
}

export async function parseCopilotSession(filePath: string, schemaVersion = '3.0'): Promise<ParseSessionResult> {
  const raw = await readFile(filePath);
  const checksum = createHash('sha256').update(raw).digest('hex');
  const payload = JSON.parse(raw.toString()) as RawCopilotSession;

  if (!payload) {
    throw new Error(`Session file ${filePath} is empty or invalid.`);
  }

  const promptTurns: ParsedPromptTurn[] = [];
  const metrics: ParsedRequestMetric[] = [];
  const responseKindCounts: Record<string, number> = {};
  let todoSnapshotCount = 0;
  let turnIndex = 0;

  for (const request of payload.requests ?? []) {
    const normalizedRequestId = extractRequestId(payload.sessionId, request, metrics.length);
    const timestamp = Date.parse(request.timestamp ?? `${payload.creationDate}`) || payload.creationDate;
    const userText = collectUserText(request);
    const messagePartKinds = collectMessagePartKinds(request);
    const variableKinds = collectVariableKinds(request);

    promptTurns.push({
      id: `${payload.sessionId}:turn-${turnIndex}`,
      role: 'user',
      text: userText,
      turnIndex,
      timestamp,
      messagePartKinds,
      variableKinds,
    });
    const userTurnIndex = turnIndex;
    turnIndex += 1;

    const {
      responseText,
      kindCounts,
      toolNames,
      firstResponseKeys,
      commandLines,
      terminalInvocations,
      undoStopCount,
    } = collectResponseData(request);
    todoSnapshotCount += (request.todoSnapshots?.length ?? 0);
    incrementKindCounts(responseKindCounts, kindCounts);

    promptTurns.push({
      id: `${payload.sessionId}:turn-${turnIndex}`,
      role: 'copilot',
      text: responseText,
      turnIndex,
      timestamp,
      messagePartKinds: [],
      variableKinds: [],
    });
    turnIndex += 1;

    metrics.push({
      requestId: normalizedRequestId,
      turnIndex: userTurnIndex,
      responseKindCounts: kindCounts,
      firstResponseKeys,
      messagePartKeys: collectMessagePartKeys(request),
      messagePartKinds,
      variableKinds,
      toolNames,
      todoSnapshotCount: request.todoSnapshots?.length ?? 0,
      commandLines,
      terminalInvocations,
      undoStopCount,
    });
  }

  return {
    sessionId: payload.sessionId,
    schemaVersion,
    responderUsername: payload.responderUsername ?? 'GitHub Copilot',
    initialLocation: payload.initialLocation ?? 'panel',
    sessionTitle: payload.customTitle,
    creationDate: payload.creationDate,
    lastMessageDate: payload.lastMessageDate,
    promptTurns,
    metrics,
    responseKindCounts,
    todoSnapshotCount,
    checksum,
  };
}

function collectUserText(request: RawCopilotRequest): string {
  const parts = request.message?.parts ?? [];
  const texts = parts
    .map((part) => {
      if ('text' in part && typeof part.text === 'string') {
        return part.text;
      }
      if ('value' in part && typeof part.value === 'string' && part.kind === 'promptText') {
        return part.value;
      }
      return undefined;
    })
    .filter((value): value is string => Boolean(value));

  return texts.join('\n').trim();
}

function collectMessagePartKinds(request: RawCopilotRequest): string[] {
  const kinds = new Set<string>();
  for (const part of request.message?.parts ?? []) {
    if (typeof part.kind === 'string') {
      kinds.add(part.kind);
    }
  }
  return [...kinds];
}

function collectVariableKinds(request: RawCopilotRequest): string[] {
  const kinds = new Set<string>();
  for (const variable of request.variableData?.variables ?? []) {
    if (variable.kind && typeof variable.kind === 'string') {
      kinds.add(variable.kind);
    }
  }
  return [...kinds];
}

function collectMessagePartKeys(request: RawCopilotRequest): string[] {
  const firstPart = request.message?.parts?.[0] ?? {};
  return Object.keys(firstPart);
}

function collectResponseData(request: RawCopilotRequest) {
  const responseText: string[] = [];
  const kindCounts: Record<string, number> = {};
  const toolNames: string[] = [];
  const firstResponseKeys: Record<string, string[]> = {};
  const commandLines: string[] = [];
  const terminalInvocations: ParsedTerminalInvocation[] = [];
  let undoStopCount = 0;

  for (const entry of request.response ?? []) {
    const kind = entry.kind ?? 'unknown';
    kindCounts[kind] = (kindCounts[kind] ?? 0) + 1;
    if (kind === 'undoStop') {
      undoStopCount += 1;
    }
    const extractedTexts = extractResponseTexts(entry);
    if (extractedTexts.length > 0) {
      responseText.push(...extractedTexts);
    }
    if (entry.toolName && typeof entry.toolName === 'string') {
      toolNames.push(entry.toolName);
    }
    if (!firstResponseKeys[kind]) {
      firstResponseKeys[kind] = Object.keys(entry);
    }
    const commandLine = extractCommandLine(entry);
    if (commandLine) {
      commandLines.push(commandLine);
    }
    const terminalInvocation = extractTerminalInvocation(entry);
    if (terminalInvocation) {
      terminalInvocations.push(terminalInvocation);
    }
  }

  const aggregatedResponseText = responseText.join('\n');
  const derivedResponseCommands = extractCommandLinesFromResponseText(aggregatedResponseText);
  if (derivedResponseCommands.length > 0 && commandLines.length === 0) {
    commandLines.push(...derivedResponseCommands);
  }

  return {
    responseText: aggregatedResponseText,
    kindCounts,
    toolNames,
    firstResponseKeys,
    commandLines,
    terminalInvocations,
    undoStopCount,
  };
}

function extractRequestId(sessionId: string, request: RawCopilotRequest, index: number): string {
  const rawId = request.requestId ?? request.id;
  if (rawId && rawId.trim().length > 0) {
    return rawId;
  }
  return createHash('sha1').update(`${sessionId}:request:${index}`).digest('hex');
}

function extractResponseTexts(entry: Record<string, unknown>): string[] {
  const texts = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) {
        texts.add(trimmed);
      }
    }
  };

  add(entry.message);
  add((entry as { value?: unknown }).value);
  const content = (entry as { content?: { value?: unknown } }).content;
  if (content && typeof content === 'object') {
    add((content as { value?: unknown }).value);
  }
  const response = (entry as { response?: { value?: unknown } }).response;
  if (response && typeof response === 'object') {
    add((response as { value?: unknown }).value);
  }

  return [...texts];
}

function extractCommandLine(entry: Record<string, unknown>): string | undefined {
  const toolSpecificData = (entry as { toolSpecificData?: unknown }).toolSpecificData;
  if (!toolSpecificData || typeof toolSpecificData !== 'object') {
    return undefined;
  }

  const candidate = (toolSpecificData as { commandLine?: unknown }).commandLine;
  if (candidate && typeof candidate === 'object') {
    const original = (candidate as { original?: unknown }).original;
    if (typeof original === 'string' && original.trim().length > 0) {
      return original.trim();
    }
  }

  return undefined;
}

function extractCommandLinesFromResponseText(responseText: string): string[] {
  if (!responseText) {
    return [];
  }
  const matches = responseText.matchAll(/^\s*Ran terminal command:\s*(.+)$/gim);
  const results: string[] = [];
  for (const match of matches) {
    const command = match[1]?.trim();
    if (command) {
      results.push(command);
    }
  }
  return results;
}

function incrementKindCounts(target: Record<string, number>, additions: Record<string, number>) {
  for (const [kind, count] of Object.entries(additions)) {
    target[kind] = (target[kind] ?? 0) + count;
  }
}

function extractTerminalInvocation(entry: Record<string, unknown>): ParsedTerminalInvocation | undefined {
  const toolSpecificData = (entry as { toolSpecificData?: unknown }).toolSpecificData;
  if (!toolSpecificData || typeof toolSpecificData !== 'object') {
    return undefined;
  }

  const toolName = (entry as { toolName?: unknown }).toolName;
  const kind = (toolSpecificData as { kind?: unknown }).kind;
  const looksLikeTerminal =
    kind === 'terminal' ||
    toolName === 'terminalCommand' ||
    (toolSpecificData as { commandLine?: unknown }).commandLine !== undefined ||
    (toolSpecificData as { terminalCommandOutput?: unknown }).terminalCommandOutput !== undefined;
  if (!looksLikeTerminal) {
    return undefined;
  }

  const commandLine = (toolSpecificData as { commandLine?: unknown }).commandLine as
    | { original?: unknown; toolEdited?: unknown }
    | undefined;
  const output = (toolSpecificData as { terminalCommandOutput?: unknown }).terminalCommandOutput as
    | { text?: unknown; truncated?: unknown }
    | undefined;
  const exitCode = coerceExitCode((toolSpecificData as { exitCode?: unknown }).exitCode);
  const normalizedOutput = normalizeTerminalOutput(output?.text);

  return {
    toolCallId: typeof (entry as { toolCallId?: unknown }).toolCallId === 'string' ? (entry as { toolCallId: string }).toolCallId : undefined,
    toolId: typeof (entry as { toolId?: unknown }).toolId === 'string' ? (entry as { toolId: string }).toolId : undefined,
    terminalCommandId:
      typeof (toolSpecificData as { terminalCommandId?: unknown }).terminalCommandId === 'string'
        ? (toolSpecificData as { terminalCommandId: string }).terminalCommandId
        : undefined,
    commandLineOriginal:
      typeof commandLine?.original === 'string' && commandLine.original.trim().length > 0
        ? commandLine.original.trim()
        : undefined,
    commandLineEdited:
      typeof commandLine?.toolEdited === 'string' && commandLine.toolEdited.trim().length > 0
        ? commandLine.toolEdited.trim()
        : undefined,
    language:
      typeof (toolSpecificData as { language?: unknown }).language === 'string'
        ? (toolSpecificData as { language: string }).language
        : undefined,
    autoApproveLabel:
      typeof (toolSpecificData as { autoApproveInfo?: { value?: unknown } }).autoApproveInfo?.value === 'string'
        ? ((toolSpecificData as { autoApproveInfo: { value: string } }).autoApproveInfo.value)
        : undefined,
    terminalCommandUri:
      typeof (toolSpecificData as { terminalCommandUri?: { scheme?: unknown; path?: unknown } }).terminalCommandUri?.path === 'string'
        ? (toolSpecificData as { terminalCommandUri: { path: string } }).terminalCommandUri.path
        : undefined,
    exitCode,
    outputText: normalizedOutput.text,
    outputFormat: normalizedOutput.format,
    outputTruncated: Boolean(output?.truncated),
    isComplete: Boolean((entry as { isComplete?: unknown }).isComplete),
    isConfirmed: coerceIsConfirmed((entry as { isConfirmed?: unknown }).isConfirmed),
  } satisfies ParsedTerminalInvocation;
}

function normalizeTerminalOutput(raw: unknown): { text?: string; format: 'text' | 'html' | 'unknown' } {
  if (typeof raw !== 'string') {
    return { format: 'unknown' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { format: 'unknown' };
  }
  const format = trimmed.startsWith('<') ? 'html' : 'text';
  const maxLength = 4000;
  if (trimmed.length <= maxLength) {
    return { text: trimmed, format };
  }
  return { text: `${trimmed.slice(0, maxLength)}…`, format };
}

function coerceIsConfirmed(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  if (value && typeof value === 'object') {
    return true;
  }
  return undefined;
}

function coerceExitCode(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      return value;
    }
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}
