export type PromptRole = 'user' | 'copilot';

export interface ParsedPromptTurn {
  id: string;
  role: PromptRole;
  text: string;
  turnIndex: number;
  timestamp: number;
  messagePartKinds: string[];
  variableKinds: string[];
}

export interface ParsedRequestMetric {
  requestId: string;
  turnIndex: number;
  responseKindCounts: Record<string, number>;
  firstResponseKeys: Record<string, string[]>;
  messagePartKeys: string[];
  messagePartKinds: string[];
  variableKinds: string[];
  toolNames: string[];
  todoSnapshotCount: number;
  commandLines: string[];
}

export interface ParsedCopilotSession {
  sessionId: string;
  schemaVersion: string;
  responderUsername: string;
  initialLocation: string;
  sessionTitle?: string;
  creationDate: number;
  lastMessageDate: number;
  promptTurns: ParsedPromptTurn[];
  metrics: ParsedRequestMetric[];
  responseKindCounts: Record<string, number>;
  todoSnapshotCount: number;
}
