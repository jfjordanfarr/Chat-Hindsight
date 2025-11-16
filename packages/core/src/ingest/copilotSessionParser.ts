import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ParsedCopilotSession, ParsedPromptTurn, ParsedRequestMetric } from '../types/copilot.js';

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
  id: string;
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

    const { responseText, kindCounts, toolNames, firstResponseKeys } = collectResponseData(request);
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
      requestId: request.id,
      turnIndex: userTurnIndex,
      responseKindCounts: kindCounts,
      firstResponseKeys,
      messagePartKeys: collectMessagePartKeys(request),
      messagePartKinds,
      variableKinds,
      toolNames,
      todoSnapshotCount: request.todoSnapshots?.length ?? 0,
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

  for (const entry of request.response ?? []) {
    const kind = entry.kind ?? 'unknown';
    kindCounts[kind] = (kindCounts[kind] ?? 0) + 1;
    if (kind === 'text' && typeof entry.message === 'string') {
      responseText.push(entry.message.trim());
    }
    if (entry.toolName && typeof entry.toolName === 'string') {
      toolNames.push(entry.toolName);
    }
    if (!firstResponseKeys[kind]) {
      firstResponseKeys[kind] = Object.keys(entry);
    }
  }

  return {
    responseText: responseText.join('\n'),
    kindCounts,
    toolNames,
    firstResponseKeys,
  };
}

function incrementKindCounts(target: Record<string, number>, additions: Record<string, number>) {
  for (const [kind, count] of Object.entries(additions)) {
    target[kind] = (target[kind] ?? 0) + count;
  }
}
