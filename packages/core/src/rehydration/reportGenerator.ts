import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { detectAutosummaryEvents } from './autosummaryDetector.js';
import { parseCopilotSession } from '../ingest/copilotSessionParser.js';
import {
  extractRecentCommandsFromMetrics,
  normalizeSessionToTranscript,
  NormalizedCommandEntry,
  NormalizedTranscript,
} from './normalizedTranscript.js';

const DEFAULT_WINDOW_SIZE = 5;
const DEFAULT_COMMAND_WINDOW = 200;
const DEFAULT_CONVERSATION_LIMIT = 1500;

export interface GenerateRehydrationReportOptions {
  rawPath?: string;
  transcriptPath?: string;
  summaryPath?: string;
  censusPath?: string;
  windowSize?: number;
  commandWindow?: number;
  commandLimit?: number;
  conversationLimit?: number;
  outputDir?: string;
  fileBasename?: string;
  now?: () => Date;
}

interface RehydrationPrompt {
  text: string;
  planDetected: boolean;
  autosummaryCount: number;
  latestAutosummaryLine?: number;
  conversationRange: {
    startLine: number;
    endLine: number;
    includedLineCount: number;
    totalLineCount: number;
    truncated: boolean;
  };
  commandCount: number;
}

interface ReplayTimelineEntry {
  lineNumber: number;
  role: 'user' | 'assistant' | 'command' | 'autosummary';
  summary: string;
  command?: string;
  status?: 'success' | 'failure' | 'unknown';
  statusSource?: CommandEntry['statusSource'];
  statusConfidence?: CommandEntry['statusConfidence'];
}

interface ArtifactHealth {
  conversationCoverage: 'full' | 'tail-only';
  autosummaryEvents: number;
  commandStatus: {
    total: number;
    success: number;
    failure: number;
    unknown: number;
    exitCodeBacked: number;
    inferred: number;
  };
  notes?: string[];
}

export interface RehydrationReport {
  generatedAt: string;
  transcriptPath: string;
  transcriptFormat: 'raw-json' | 'markdown';
  session?: {
    sessionId: string;
    title?: string;
    creationDate: number;
    lastMessageDate: number;
    requestCount: number;
    responseKindCounts: Record<string, number>;
    todoSnapshotCount: number;
  };
  stats: {
    lineCount: number;
  };
  autosummaryEvents: Array<{
    lineNumber: number;
    surroundingLines: string[];
  }>;
  lastPlan?: PlanBlock;
  recentCommands: CommandEntry[];
  artifacts: Record<string, { path: string; lineCount: number }>;
  conversation: ConversationSlice;
  rehydrationGuidance: string;
  rehydrationPrompt: RehydrationPrompt;
  replayTimeline: ReplayTimelineEntry[];
  artifactHealth: ArtifactHealth;
}

export interface GenerateRehydrationReportResult {
  report: RehydrationReport;
  conversation: ConversationContext;
}

export async function generateRehydrationReport(
  options: GenerateRehydrationReportOptions
): Promise<GenerateRehydrationReportResult> {
  const defaults = {
    windowSize: options.windowSize ?? DEFAULT_WINDOW_SIZE,
    commandWindow: options.commandWindow ?? DEFAULT_COMMAND_WINDOW,
    commandLimit: options.commandLimit,
    conversationLimit: options.conversationLimit ?? DEFAULT_CONVERSATION_LIMIT,
  };
  const conversation = await loadConversation(options);
  const autosummaryEvents = detectAutosummaryEvents(conversation.text, defaults.windowSize);
  const lastEventLine = autosummaryEvents.at(-1)?.lineNumber ?? conversation.lines.length + 1;
  const plan = extractLastPlanBlock(conversation.lines, lastEventLine);
  const initialCommands = deriveRecentCommands(
    conversation,
    conversation.lines.length + 1,
    defaults.commandWindow,
    defaults.commandLimit
  );
  const commands = refineCommandStatuses(initialCommands);
  const artifacts = await loadArtifacts(options);
  const conversationSlice = buildConversationSlice(
    conversation,
    conversation.lines.length + 1,
    defaults.conversationLimit
  );
  const guidance = buildRehydrationGuidance(conversation, conversationSlice, plan, autosummaryEvents);
  const replayTimeline = buildReplayTimeline(conversation, commands, autosummaryEvents);
  const rehydrationPrompt = buildRehydrationPrompt({
    slice: conversationSlice,
    plan,
    commands,
    autosummaryEvents,
  });
  const artifactHealth = buildArtifactHealth({ slice: conversationSlice, commands, autosummaryEvents });

  const report: RehydrationReport = {
    generatedAt: (options.now?.() ?? new Date()).toISOString(),
    transcriptPath: conversation.path,
    transcriptFormat: conversation.type === 'raw' ? 'raw-json' : 'markdown',
    session:
      conversation.type === 'raw'
        ? {
            sessionId: conversation.normalized.sessionId,
            title: conversation.normalized.sessionTitle,
            creationDate: conversation.normalized.creationDate,
            lastMessageDate: conversation.normalized.lastMessageDate,
            requestCount: conversation.normalized.metrics.length,
            responseKindCounts: conversation.normalized.responseKindCounts,
            todoSnapshotCount: conversation.normalized.todoSnapshotCount,
          }
        : undefined,
    stats: {
      lineCount: conversation.lines.length,
    },
    autosummaryEvents,
    lastPlan: plan,
    recentCommands: commands,
    artifacts,
    conversation: conversationSlice,
    rehydrationGuidance: guidance,
    rehydrationPrompt,
    replayTimeline,
    artifactHealth,
  };

  return { report, conversation };
}

export async function writeRehydrationReport(
  options: GenerateRehydrationReportOptions & { outputDir?: string; fileBasename?: string }
): Promise<{ report: RehydrationReport; filePath: string }> {
  const { report } = await generateRehydrationReport(options);
  const filePath = await persistRehydrationReport(report, options);
  return { report, filePath };
}

export async function persistRehydrationReport(
  report: RehydrationReport,
  options: { outputDir?: string; fileBasename?: string } = {}
): Promise<string> {
  const outputDir = path.resolve(options.outputDir ?? 'AI-Agent-Workspace/ChatHistory/derived/live/rehydration');
  await mkdir(outputDir, { recursive: true });
  const fileName = options.fileBasename ?? `rehydration-${Date.now()}.json`;
  const fullPath = path.join(outputDir, fileName);
  await writeFile(fullPath, JSON.stringify(report, null, 2));
  return fullPath;
}

interface RawConversationContext {
  type: 'raw';
  path: string;
  normalized: NormalizedTranscript;
  lines: string[];
  text: string;
}

interface MarkdownConversationContext {
  type: 'markdown';
  path: string;
  lines: string[];
  text: string;
}

type ConversationContext = RawConversationContext | MarkdownConversationContext;

async function loadConversation(options: GenerateRehydrationReportOptions): Promise<ConversationContext> {
  if (options.rawPath) {
    return loadRawConversation(options.rawPath);
  }
  if (options.transcriptPath) {
    return loadMarkdownConversation(options.transcriptPath);
  }
  throw new Error('A rawPath or transcriptPath must be provided to generate a rehydration report.');
}

async function loadRawConversation(rawPath: string): Promise<RawConversationContext> {
  const resolved = path.resolve(rawPath);
  const parsed = await parseCopilotSession(resolved);
  const normalized = normalizeSessionToTranscript(parsed, resolved);
  return {
    type: 'raw',
    path: resolved,
    normalized,
    lines: normalized.lines,
    text: normalized.lines.join('\n'),
  } satisfies RawConversationContext;
}

async function loadMarkdownConversation(transcriptPath: string): Promise<MarkdownConversationContext> {
  const raw = await readFile(transcriptPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  return {
    type: 'markdown',
    path: path.resolve(transcriptPath),
    lines,
    text: raw,
  } satisfies MarkdownConversationContext;
}

async function loadArtifacts(options: GenerateRehydrationReportOptions) {
  const artifacts: Record<string, { path: string; lineCount: number }> = {};
  if (options.summaryPath) {
    artifacts.summary = await summarizeArtifact(options.summaryPath);
  }
  if (options.censusPath) {
    artifacts.census = await summarizeArtifact(options.censusPath);
  }
  return artifacts;
}

async function summarizeArtifact(filePath: string) {
  const abs = path.resolve(filePath);
  const content = await readFile(abs, 'utf8');
  return {
    path: abs,
    lineCount: content.split(/\r?\n/).length,
  };
}

interface PlanBlock {
  startLine: number;
  lines: string[];
}

interface CommandEntry {
  lineNumber: number;
  command: string;
  status: 'success' | 'failure' | 'unknown';
  statusSource?: 'exit-code' | 'output-text' | 'transcript' | 'unknown';
  statusConfidence?: 'high' | 'medium' | 'low';
  statusReason?: string;
  requestId?: string;
  turnIndex?: number;
  exitCode?: number | null;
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

interface ConversationSlice {
  totalLineCount: number;
  includedLineCount: number;
  startLine: number;
  endLine: number;
  lines: string[];
  truncated: boolean;
}

function extractLastPlanBlock(lines: string[], beforeLine: number): PlanBlock | undefined {
  const sentinel = /^GitHub Copilot:\s*(?:\*\*?Plan\*\*?|Plan:?)/i;
  for (let index = Math.min(lines.length, beforeLine) - 1; index >= 0; index -= 1) {
    if (!sentinel.test(lines[index] ?? '')) {
      continue;
    }

    const block: string[] = [lines[index] ?? ''];
    let cursor = index + 1;
    while (cursor < lines.length) {
      const line = lines[cursor] ?? '';
      if (/^\s*$/.test(line)) {
        block.push(line);
        cursor += 1;
        continue;
      }
      if (/^(User|GitHub Copilot):/.test(line)) {
        break;
      }
      block.push(line);
      cursor += 1;
    }

    return {
      startLine: index + 1,
      lines: block,
    };
  }

  return undefined;
}

function deriveRecentCommands(
  conversation: ConversationContext,
  beforeLine: number,
  windowSize: number,
  limit?: number
): CommandEntry[] {
  if (conversation.type === 'raw') {
    const normalizedEntries = extractRecentCommandsFromMetrics(conversation.normalized, {
      cutoffLine: beforeLine,
      windowSize,
      limit,
    });
    if (normalizedEntries.length > 0) {
      return normalizedEntries.map(mapNormalizedCommandEntry);
    }
    // Fallback: raw transcripts without request metrics (e.g., truncated fixtures) still surface commands
    return extractCommandsFromLines(conversation.lines, beforeLine, windowSize, limit);
  }

  return extractCommandsFromLines(conversation.lines, beforeLine, windowSize, limit);
}

function mapNormalizedCommandEntry(entry: NormalizedCommandEntry): CommandEntry {
  return {
    lineNumber: entry.lineNumber,
    command: entry.command,
    status: entry.status,
    statusSource: entry.statusSource,
    statusConfidence: entry.statusConfidence,
    statusReason: entry.statusReason,
    requestId: entry.requestId,
    turnIndex: entry.turnIndex,
    exitCode: entry.exitCode,
    isComplete: entry.isComplete,
    isConfirmed: entry.isConfirmed,
    outputPreview: entry.outputPreview,
    outputFormat: entry.outputFormat,
    outputTruncated: entry.outputTruncated,
    toolCallId: entry.toolCallId,
    toolId: entry.toolId,
    terminalCommandId: entry.terminalCommandId,
    autoApproveLabel: entry.autoApproveLabel,
  } satisfies CommandEntry;
}

function extractCommandsFromLines(
  lines: string[],
  beforeLine: number,
  windowSize: number,
  limit?: number
): CommandEntry[] {
  const start = Math.max(0, beforeLine - windowSize);
  const end = Math.min(lines.length, beforeLine);
  const entries: CommandEntry[] = [];

  for (let index = start; index < end; index += 1) {
    const line = lines[index] ?? '';
    const match = line.match(/\bRan terminal command:\s*(.+)$/);
    if (!match) {
      continue;
    }
    entries.push({
      lineNumber: index + 1,
      command: match[1].trim(),
      status: 'unknown',
      statusSource: 'transcript',
      statusConfidence: 'low',
    });
    if (limit && entries.length >= limit) {
      break;
    }
  }

  return entries;
}

function buildConversationSlice(
  conversation: ConversationContext,
  beforeLine: number,
  limit: number
): ConversationSlice {
  const totalLines = conversation.lines.length;
  const normalizedBeforeLine = Number.isFinite(beforeLine)
    ? Math.min(Math.max(Math.trunc(beforeLine), 1), totalLines + 1)
    : totalLines + 1;
  const effectiveLimit = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : totalLines;
  const endExclusive = Math.max(0, Math.min(totalLines, normalizedBeforeLine - 1));
  const startIndex = effectiveLimit > 0 ? Math.max(0, endExclusive - effectiveLimit) : 0;
  const lines = conversation.lines.slice(startIndex, endExclusive);
  const includedLineCount = lines.length;
  const startLine = includedLineCount > 0 ? startIndex + 1 : Math.min(startIndex + 1, totalLines + 1);
  const endLine = includedLineCount > 0 ? startIndex + includedLineCount : startLine - 1;

  return {
    totalLineCount: totalLines,
    includedLineCount,
    startLine,
    endLine,
    lines,
    truncated: lines.length < totalLines,
  } satisfies ConversationSlice;
}

function buildRehydrationGuidance(
  conversation: ConversationContext,
  slice: ConversationSlice,
  plan: PlanBlock | undefined,
  autosummaryEvents: RehydrationReport['autosummaryEvents']
): string {
  const instructions: string[] = [];
  const eventSummary = autosummaryEvents.length
    ? `Detected ${autosummaryEvents.length} autosummary event${autosummaryEvents.length === 1 ? '' : 's'}.`
    : 'No autosummary markers detected; using latest conversation excerpt.';
  instructions.push(eventSummary);
  instructions.push(
    `Review lines ${slice.startLine}-${slice.endLine} (out of ${slice.totalLineCount}) to re-establish immediate context.`
  );
  if (slice.truncated) {
    instructions.push(
      `For deeper history, load the full transcript but prioritize the final ${slice.includedLineCount} lines to stay within context budgets.`
    );
  }
  if (plan) {
    instructions.push(`Reinstate the plan recorded at line ${plan.startLine} before issuing new tasks.`);
  } else {
    instructions.push('No prior plan detected; draft a fresh plan grounded in this excerpt.');
  }
  instructions.push(
    'When prompting Copilot, reference the `recentCommands` table to avoid redundant executions and mention prior outcomes.'
  );
  instructions.push(
    conversation.type === 'raw'
      ? 'Prefer the raw session JSON for any additional telemetry (command outputs, approvals, etc.).'
      : 'Consider regenerating the report from the raw session JSON to capture telemetry-rich metadata.'
  );
  instructions.push('Keep follow-up prompts concise (<1.5k tokens) to prevent immediate re-summarization.');

  return instructions
    .map((line, index) => `${index + 1}. ${line}`)
    .join('\n');
}

function refineCommandStatuses(entries: CommandEntry[]): CommandEntry[] {
  return entries.map((entry) => {
    const enriched: CommandEntry = { ...entry };

    if (enriched.statusSource === 'exit-code' && enriched.status !== 'unknown') {
      enriched.statusConfidence = enriched.statusConfidence ?? 'high';
      if (enriched.exitCode !== undefined && enriched.exitCode !== null) {
        enriched.statusReason = enriched.statusReason ?? `exit ${enriched.exitCode}`;
      }
      return enriched;
    }

    const preview = enriched.outputPreview ?? '';
    if (enriched.status === 'unknown') {
      const inference = inferStatusFromOutput(preview);
      if (inference) {
        enriched.status = inference.status;
        enriched.statusSource = 'output-text';
        enriched.statusConfidence = inference.confidence;
        enriched.statusReason = inference.reason;
        return enriched;
      }
    }

    if (!enriched.statusSource) {
      enriched.statusSource = 'unknown';
    }

    return enriched;
  });
}

function inferStatusFromOutput(
  output: string | undefined
): { status: 'success' | 'failure'; reason: string; confidence: 'medium' | 'low' } | undefined {
  if (!output) {
    return undefined;
  }

  const compact = collapseWhitespace(output).slice(0, 400);
  const failureMatch = matchKeyword(compact, [/\bfail(?:ed|ure)?\b/i, /\berror\b/i, /traceback/i, /exception/i, /not found/i, /denied/i, /timed out/i]);
  if (failureMatch) {
    return {
      status: 'failure',
      reason: `output keyword "${failureMatch}"`,
      confidence: 'medium',
    };
  }

  const successMatch = matchKeyword(compact, [/\bpass(?:ed)?\b/i, /\bsuccess\b/i, /\bcompleted?\b/i, /all good/i, /\ball tests pass/i, /\bdone\b/i, /\bok\b/i]);
  if (successMatch) {
    return {
      status: 'success',
      reason: `output keyword "${successMatch}"`,
      confidence: 'medium',
    };
  }

  return undefined;
}

function matchKeyword(text: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[0]) {
      return match[0];
    }
  }
  return undefined;
}

function buildRehydrationPrompt(args: {
  slice: ConversationSlice;
  plan?: PlanBlock;
  commands: CommandEntry[];
  autosummaryEvents: RehydrationReport['autosummaryEvents'];
}): RehydrationPrompt {
  const latestAutosummaryLine = args.autosummaryEvents.at(-1)?.lineNumber;
  const planSnippet = args.plan ? summarizePlanLines(args.plan.lines) : undefined;
  const commandSummaries = summarizeCommandsForPrompt(args.commands);
  const lines: string[] = [];

  lines.push('Autosummary detected; rehydrating context.');
  if (latestAutosummaryLine !== undefined) {
    lines.push(`Latest autosummary at raw line ${latestAutosummaryLine}.`);
  }
  const contextLine = `Use lines ${args.slice.startLine}-${args.slice.endLine} (${args.slice.includedLineCount}/${args.slice.totalLineCount}) as immediate context${
    args.slice.truncated ? ' (tail only)' : ''
  }.`;
  lines.push(contextLine);
  lines.push(planSnippet ? `Prior plan excerpt: ${planSnippet}` : 'No prior plan captured; draft a new plan from this context.');
  lines.push(
    commandSummaries.length
      ? `Recent commands (${args.commands.length} total): ${commandSummaries.join('; ')}.`
      : 'Recent commands: none recorded near the loss.'
  );
  lines.push('Restate the plan, confirm command outcomes, and continue without rerunning successful steps.');

  return {
    text: lines.join('\n'),
    planDetected: Boolean(args.plan),
    autosummaryCount: args.autosummaryEvents.length,
    latestAutosummaryLine,
    conversationRange: {
      startLine: args.slice.startLine,
      endLine: args.slice.endLine,
      includedLineCount: args.slice.includedLineCount,
      totalLineCount: args.slice.totalLineCount,
      truncated: args.slice.truncated,
    },
    commandCount: args.commands.length,
  } satisfies RehydrationPrompt;
}

function summarizePlanLines(lines: string[]): string {
  const cleaned = collapseWhitespace(
    lines
      .map((line) => line.replace(/^GitHub Copilot:\s*/i, '').trim())
      .filter((line) => line.length > 0)
      .join(' ')
  );
  return truncateText(cleaned || '(empty plan)', 220);
}

function summarizeCommandsForPrompt(commands: CommandEntry[], limit = 3): string[] {
  const recent = commands.slice(-limit);
  return recent.map((command) => {
    const statusLabel = command.status === 'unknown' ? 'unknown' : command.status;
    const sourceLabel = command.statusSource && command.statusSource !== 'unknown' ? ` via ${command.statusSource}` : '';
    return `${truncateText(command.command, 120)} (${statusLabel}${sourceLabel})`;
  });
}

function buildReplayTimeline(
  conversation: ConversationContext,
  commands: CommandEntry[],
  autosummaryEvents: RehydrationReport['autosummaryEvents'],
  limit = 12
): ReplayTimelineEntry[] {
  const anchorLine = autosummaryEvents.at(-1)?.lineNumber ?? conversation.lines.length;
  const windowStart = Math.max(0, anchorLine - 180);
  const events: ReplayTimelineEntry[] = [];

  for (const event of autosummaryEvents.slice(-3)) {
    events.push({
      lineNumber: event.lineNumber,
      role: 'autosummary',
      summary: 'Autosummary triggered.',
    });
  }

  const commandEntries = commands.filter((entry) => entry.lineNumber <= anchorLine && entry.lineNumber >= windowStart + 1);
  for (const entry of commandEntries) {
    events.push({
      lineNumber: entry.lineNumber,
      role: 'command',
      summary: formatCommandTimelineEntry(entry),
      command: entry.command,
      status: entry.status,
      statusSource: entry.statusSource,
      statusConfidence: entry.statusConfidence,
    });
  }

  let index = windowStart;
  while (index < anchorLine) {
    const line = conversation.lines[index] ?? '';
    const match = line.match(/^(User|GitHub Copilot):\s*(.*)$/);
    if (match) {
      const role = match[1] === 'User' ? 'user' : 'assistant';
      const { summary, nextIndex } = buildSpeakerTimelineSummary(conversation.lines, index);
      events.push({
        lineNumber: index + 1,
        role,
        summary,
      });
      index = Math.max(nextIndex, index + 1);
      continue;
    }
    index += 1;
  }

  events.sort((a, b) => a.lineNumber - b.lineNumber);
  const unique: ReplayTimelineEntry[] = [];
  const seen = new Set<string>();
  for (const entry of events) {
    const key = `${entry.role}:${entry.lineNumber}:${entry.summary}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(entry);
  }

  return unique.slice(Math.max(0, unique.length - limit));
}

function buildSpeakerTimelineSummary(lines: string[], startIndex: number): { summary: string; nextIndex: number } {
  const firstLine = lines[startIndex] ?? '';
  const match = firstLine.match(/^(User|GitHub Copilot):\s*(.*)$/);
  const collected: string[] = [];
  if (match) {
    const body = match[2]?.trim() ?? '';
    if (body) {
      collected.push(body);
    }
  }

  let cursor = startIndex + 1;
  while (cursor < lines.length) {
    const candidate = lines[cursor] ?? '';
    if (/^(User|GitHub Copilot):/.test(candidate)) {
      break;
    }
    if (candidate.trim()) {
      collected.push(candidate.trim());
    }
    if (collapseWhitespace(collected.join(' ')).length >= 200) {
      break;
    }
    cursor += 1;
  }

  const summary = truncateText(collapseWhitespace(collected.join(' ')) || '(no content)', 180);
  return { summary, nextIndex: cursor };
}

function formatCommandTimelineEntry(command: CommandEntry): string {
  const statusLabel = command.status;
  const sourceLabel = command.statusSource && command.statusSource !== 'unknown' ? ` via ${command.statusSource}` : '';
  return `${truncateText(command.command, 120)} (${statusLabel}${sourceLabel})`;
}

function buildArtifactHealth(args: {
  slice: ConversationSlice;
  commands: CommandEntry[];
  autosummaryEvents: RehydrationReport['autosummaryEvents'];
}): ArtifactHealth {
  const successes = args.commands.filter((entry) => entry.status === 'success').length;
  const failures = args.commands.filter((entry) => entry.status === 'failure').length;
  const unknowns = args.commands.filter((entry) => entry.status === 'unknown').length;
  const exitBacked = args.commands.filter((entry) => entry.statusSource === 'exit-code').length;
  const inferred = args.commands.filter((entry) => entry.statusSource === 'output-text').length;

  const notes: string[] = [];
  if (args.slice.truncated) {
    notes.push(`Conversation truncated to last ${args.slice.includedLineCount} line${args.slice.includedLineCount === 1 ? '' : 's'}.`);
  }
  if (unknowns > 0) {
    notes.push(`${unknowns} command${unknowns === 1 ? '' : 's'} lack status; rerun or inspect output.`);
  }
  if (exitBacked === 0 && args.commands.length > 0) {
    notes.push('No commands reported exit codes; treat outcomes cautiously.');
  }
  if (notes.length > 3) {
    notes.length = 3;
  }

  return {
    conversationCoverage: args.slice.truncated ? 'tail-only' : 'full',
    autosummaryEvents: args.autosummaryEvents.length,
    commandStatus: {
      total: args.commands.length,
      success: successes,
      failure: failures,
      unknown: unknowns,
      exitCodeBacked: exitBacked,
      inferred,
    },
    notes: notes.length ? notes : undefined,
  } satisfies ArtifactHealth;
}

function truncateText(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, Math.max(0, limit - 1))}…`;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export type {
  CommandEntry,
  ConversationSlice,
  ConversationContext,
  PlanBlock,
  RehydrationPrompt,
  ReplayTimelineEntry,
  ArtifactHealth,
};