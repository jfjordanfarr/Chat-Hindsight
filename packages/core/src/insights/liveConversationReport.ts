import type Database from 'better-sqlite3';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { SessionRepository } from '../repositories/sessionRepository.js';
import { RequestMetricsRepository } from '../repositories/requestMetricsRepository.js';
import { PromptTurnRepository } from '../repositories/promptTurnRepository.js';
import type { PromptTurnRecord } from '../repositories/promptTurnRepository.js';
import { InsightRepository, type InsightRecord } from '../repositories/insightRepository.js';
import { deriveCommandSignature, extractCommandTexts } from '../telemetry/requestMetricsRecorder.js';

export interface GenerateLiveConversationReportOptions {
  db: Database.Database;
  workspaceId: string;
  sessionLimit?: number;
  latestFailureLimit?: number;
}

export interface LiveCommandStat {
  signature: string;
  sampleText: string;
  attempts: number;
  failures: number;
  failureRate: number;
  lastFailureAt?: number;
  lastFailureReasons?: string[];
  confidence: WilsonInterval;
}

export interface LiveFailureEvent {
  sessionId: string;
  commandSignature: string;
  commandText: string;
  timestamp: number;
  reasons: string[];
}

export interface LiveConversationSessionStats {
  sessionId: string;
  sourceSessionId: string;
  title?: string;
  responder: string;
  path: string;
  creationDate: number;
  lastMessageDate: number;
  requestCount: number;
  commandAttempts: number;
  commandFailures: number;
  failureRate: number;
  topFailingCommands: LiveCommandStat[];
  latestFailures: LiveFailureEvent[];
}

export interface LiveConversationReport {
  generatedAt: number;
  workspaceId: string;
  sessions: LiveConversationSessionStats[];
  summary: {
    totalSessions: number;
    totalAttempts: number;
    totalFailures: number;
    failureRate: number;
    distinctCommands: number;
    topFailingCommands: LiveCommandStat[];
    latestFailures: LiveFailureEvent[];
  };
  insights: {
    active: InsightRecord[];
  };
  rehydration: RehydrationTelemetry;
  markdown: string;
}

interface WilsonInterval {
  lower: number;
  upper: number;
}

interface CommandAccumulator {
  signature: string;
  sampleText: string;
  attempts: number;
  failures: number;
  lastFailureAt?: number;
  lastFailureReasons?: string[];
}

interface SessionAccumulator {
  commands: Map<string, CommandAccumulator>;
  latestFailures: LiveFailureEvent[];
  attempts: number;
  failures: number;
}

interface CommandCandidate {
  signature: string;
  sampleText: string;
}

export function generateLiveConversationReport(options: GenerateLiveConversationReportOptions): LiveConversationReport {
  const sessionRepo = new SessionRepository(options.db);
  const sessions = sessionRepo.list({
    workspaceId: options.workspaceId,
    status: 'summarized',
    limit: options.sessionLimit ?? 5,
  });

  const insightRepo = new InsightRepository(options.db);
  const insights = insightRepo
    .listByWorkspace(options.workspaceId)
    .filter((record) => record.state !== 'resolved');

  const rehydration = collectRehydrationTelemetry();

  if (sessions.length === 0) {
    return {
      generatedAt: Date.now(),
      workspaceId: options.workspaceId,
      sessions: [],
      summary: {
        totalSessions: 0,
        totalAttempts: 0,
        totalFailures: 0,
        failureRate: 0,
        distinctCommands: 0,
        topFailingCommands: [],
        latestFailures: [],
      },
      insights: { active: insights },
      rehydration,
      markdown: buildEmptyMarkdown(options.workspaceId, rehydration),
    };
  }

  const sessionIds = sessions.map((session) => session.id);
  const requestRepo = new RequestMetricsRepository(options.db);
  const promptRepo = new PromptTurnRepository(options.db);
  const metrics = requestRepo.getBySessionIds(sessionIds);
  const promptTurns = promptRepo.getBySessionIds(sessionIds);
  const promptsBySession = indexPromptTurns(promptTurns);

  const sessionStats = new Map<string, SessionAccumulator>();
  const globalCommands = new Map<string, CommandAccumulator>();
  const latestFailures: LiveFailureEvent[] = [];
  const distinctCommandSignatures = new Set<string>();
  let totalAttempts = 0;
  let totalFailures = 0;

  for (const session of sessions) {
    sessionStats.set(session.id, {
      commands: new Map(),
      latestFailures: [],
      attempts: 0,
      failures: 0,
    });
  }

  for (const metric of metrics) {
    const sessionAccumulator = sessionStats.get(metric.sessionId);
    if (!sessionAccumulator) continue;
    const promptMap = promptsBySession.get(metric.sessionId);
    if (!promptMap) continue;
    const userTurn = promptMap.get(metric.turnIndex);
    const failureReasons = metric.failureReasons ?? [];
    const isFailure = failureReasons.length > 0;
    const timestamp = userTurn?.timestamp ?? metric.createdAt;
    const commandCandidates = collectCommandCandidates(userTurn?.text ?? '', metric.commandLines ?? []);
    if (commandCandidates.length === 0) {
      continue;
    }

    for (const candidate of commandCandidates) {
      sessionAccumulator.attempts += 1;
      totalAttempts += 1;
      distinctCommandSignatures.add(candidate.signature);

      if (isFailure) {
        sessionAccumulator.failures += 1;
        totalFailures += 1;
        const failureEvent: LiveFailureEvent = {
          sessionId: metric.sessionId,
          commandSignature: candidate.signature,
          commandText: candidate.sampleText,
          timestamp,
          reasons: failureReasons,
        };
        sessionAccumulator.latestFailures.push(failureEvent);
        latestFailures.push(failureEvent);
      }

      const sessionCommand = sessionAccumulator.commands.get(candidate.signature) ?? {
        signature: candidate.signature,
        sampleText: candidate.sampleText,
        attempts: 0,
        failures: 0,
      };
      sessionCommand.attempts += 1;
      if (!sessionCommand.sampleText) {
        sessionCommand.sampleText = candidate.sampleText;
      }
      if (isFailure) {
        sessionCommand.failures += 1;
        sessionCommand.lastFailureAt = timestamp;
        sessionCommand.lastFailureReasons = failureReasons;
      }
      sessionAccumulator.commands.set(candidate.signature, sessionCommand);

      const globalCommand = globalCommands.get(candidate.signature) ?? {
        signature: candidate.signature,
        sampleText: candidate.sampleText,
        attempts: 0,
        failures: 0,
      };
      globalCommand.attempts += 1;
      if (!globalCommand.sampleText) {
        globalCommand.sampleText = candidate.sampleText;
      }
      if (isFailure) {
        globalCommand.failures += 1;
        globalCommand.lastFailureAt = timestamp;
        globalCommand.lastFailureReasons = failureReasons;
      }
      globalCommands.set(candidate.signature, globalCommand);
    }
  }

  const latestFailureLimit = options.latestFailureLimit ?? 5;
  latestFailures.sort((a, b) => b.timestamp - a.timestamp);
  const trimmedLatestFailures = latestFailures.slice(0, latestFailureLimit);

  const sessionSummaries: LiveConversationSessionStats[] = sessions.map((session) => {
    const accumulator = sessionStats.get(session.id)!;
    const topCommands = summarizeCommandMap(accumulator.commands);
    const sessionLatest = accumulator.latestFailures
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, latestFailureLimit);

    return {
      sessionId: session.id,
      sourceSessionId: session.sourceSessionId,
      title: session.sessionTitle,
      responder: session.responderUsername,
      path: session.path,
      creationDate: session.creationDate,
      lastMessageDate: session.lastMessageDate,
      requestCount: session.requestCount,
      commandAttempts: accumulator.attempts,
      commandFailures: accumulator.failures,
      failureRate: ratio(accumulator.failures, accumulator.attempts),
      topFailingCommands: topCommands,
      latestFailures: sessionLatest,
    } satisfies LiveConversationSessionStats;
  });

  const topFailingCommands = summarizeCommandMap(globalCommands);
  const summaryBlock = {
    totalSessions: sessions.length,
    totalAttempts,
    totalFailures,
    failureRate: ratio(totalFailures, totalAttempts),
    distinctCommands: distinctCommandSignatures.size,
    topFailingCommands,
    latestFailures: trimmedLatestFailures,
  };

  return {
    generatedAt: Date.now(),
    workspaceId: options.workspaceId,
    sessions: sessionSummaries,
    summary: summaryBlock,
    insights: {
      active: insights,
    },
    rehydration,
    markdown: buildMarkdown(options.workspaceId, sessionSummaries, summaryBlock, rehydration),
  };
}

function indexPromptTurns(records: PromptTurnRecord[]) {
  const map = new Map<string, Map<number, PromptTurnRecord>>();
  for (const record of records) {
    const sessionMap = map.get(record.sessionId) ?? new Map<number, PromptTurnRecord>();
    sessionMap.set(record.turnIndex, record);
    map.set(record.sessionId, sessionMap);
  }
  return map;
}

function summarizeCommandMap(commands: Map<string, CommandAccumulator>): LiveCommandStat[] {
  const stats: LiveCommandStat[] = [];
  for (const accumulator of commands.values()) {
    if (accumulator.attempts === 0) continue;
    if (accumulator.failures === 0) continue;
    const failureRate = ratio(accumulator.failures, accumulator.attempts);
    stats.push({
      signature: accumulator.signature,
      sampleText: accumulator.sampleText,
      attempts: accumulator.attempts,
      failures: accumulator.failures,
      failureRate,
      lastFailureAt: accumulator.lastFailureAt,
      lastFailureReasons: accumulator.lastFailureReasons,
      confidence: wilsonInterval(accumulator.failures, accumulator.attempts),
    });
  }
  stats.sort((a, b) => {
    if (b.failures === a.failures) {
      return b.attempts - a.attempts;
    }
    return b.failures - a.failures;
  });
  return stats.slice(0, 5);
}

function collectCommandCandidates(userText: string | undefined, toolCommandLines: string[]): CommandCandidate[] {
  const candidates: CommandCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (text: string, options?: { allowDuplicates?: boolean }) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const signature = deriveCommandSignature(trimmed);
    if (!signature) return;
    if (!options?.allowDuplicates) {
      const key = `${signature}::${trimmed}`;
      if (seen.has(key)) return;
      seen.add(key);
    }
    candidates.push({ signature, sampleText: trimmed });
  };

  const manualTexts = extractCommandTexts(userText ?? '');
  if (manualTexts.length > 0) {
    for (const text of manualTexts) {
      addCandidate(text);
    }
  } else if (userText && userText.trim().length > 0) {
    addCandidate(userText);
  }

  for (const line of toolCommandLines ?? []) {
    addCandidate(line, { allowDuplicates: true });
  }

  return candidates;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return numerator / denominator;
}

function wilsonInterval(failures: number, attempts: number, z = 1.96): WilsonInterval {
  if (attempts === 0) {
    return { lower: 0, upper: 0 };
  }
  const pHat = failures / attempts;
  const denominator = 1 + (z ** 2) / attempts;
  const centre = pHat + (z ** 2) / (2 * attempts);
  const margin = z * Math.sqrt((pHat * (1 - pHat) + (z ** 2) / (4 * attempts)) / attempts);
  return {
    lower: Math.max(0, (centre - margin) / denominator),
    upper: Math.min(1, (centre + margin) / denominator),
  } satisfies WilsonInterval;
}

function buildMarkdown(
  workspaceId: string,
  sessions: LiveConversationSessionStats[],
  summary: {
    totalSessions: number;
    totalAttempts: number;
    totalFailures: number;
    failureRate: number;
    distinctCommands: number;
    topFailingCommands: LiveCommandStat[];
    latestFailures: LiveFailureEvent[];
  },
  rehydration: RehydrationTelemetry
): string {
  const lines: string[] = [];
  lines.push('# Chat Hindsight — Live Report');
  lines.push(`Workspace **${workspaceId}** · Generated ${new Date().toISOString()}`);
  lines.push('');
  lines.push(
    `Sessions monitored: **${summary.totalSessions}** · Commands observed: **${summary.totalAttempts}** · Failure rate: **${formatPercent(summary.failureRate)}** (${summary.totalFailures}/${summary.totalAttempts})`
  );
  lines.push(`Distinct commands: **${summary.distinctCommands}**`);
  lines.push('');

  lines.push('## Rehydration telemetry');
  if (rehydration.reportCount === 0) {
    lines.push('_No rehydration recovery data yet._');
  } else {
    lines.push(`Reports captured: **${rehydration.reportCount}**`);
    if (rehydration.latestReport) {
      lines.push(
        `Last report: ${rehydration.latestReport.generatedAt} · autosummary events: ${rehydration.latestReport.autosummaryEventCount} · plan lines: ${rehydration.latestReport.planLineCount} · recent commands: ${rehydration.latestReport.recentCommandCount}`
      );
    }
  }
  lines.push('');

  if (summary.topFailingCommands.length > 0) {
    lines.push('## Top failing commands');
    lines.push('| Command | Attempts | Failures | Failure rate | Last failure |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const command of summary.topFailingCommands) {
      lines.push(
        `| \`${command.signature}\` | ${command.attempts} | ${command.failures} | ${formatPercent(command.failureRate)} | ${formatTimestamp(command.lastFailureAt)} |`
      );
    }
    lines.push('');
  } else {
    lines.push('_No command failures detected yet._');
    lines.push('');
  }

  if (summary.latestFailures.length > 0) {
    lines.push('## Latest failures');
    for (const failure of summary.latestFailures) {
      lines.push(
        `- ${formatTimestamp(failure.timestamp)} · \`${failure.commandSignature}\` · ${failure.reasons.join(', ') || 'reason unknown'}`
      );
    }
    lines.push('');
  }

  for (const session of sessions) {
    lines.push(`### Session ${session.title ?? session.sourceSessionId}`);
    lines.push(
      `Requests ${session.requestCount}, commands ${session.commandAttempts}, failure rate ${formatPercent(session.failureRate)}.`
    );
    if (session.topFailingCommands.length > 0) {
      for (const command of session.topFailingCommands) {
        lines.push(
          `- \`${command.signature}\` · ${command.failures}/${command.attempts} failures (${formatPercent(command.failureRate)})`
        );
      }
    } else {
      lines.push('- No failing commands detected.');
    }
    lines.push('');
  }

  return lines.join('\n');
}

function buildEmptyMarkdown(workspaceId: string, rehydration: RehydrationTelemetry): string {
  const lines: string[] = [];
  lines.push('# Chat Hindsight — Live Report');
  lines.push(`Workspace **${workspaceId}** · Generated ${new Date().toISOString()}`);
  lines.push('');
  lines.push('No summarized sessions yet.');
  lines.push('');
  lines.push('## Rehydration telemetry');
  if (rehydration.reportCount === 0) {
    lines.push('_No rehydration recovery data yet._');
  } else {
    lines.push(`Reports captured: **${rehydration.reportCount}**`);
  }
  lines.push('');
  return lines.join('\n');
}

export interface RehydrationTelemetry {
  reportCount: number;
  latestReport?: {
    generatedAt: string;
    transcriptPath: string;
    autosummaryEventCount: number;
    planLineCount: number;
    recentCommandCount: number;
  };
}

function collectRehydrationTelemetry(): RehydrationTelemetry {
  const directory = path.resolve('AI-Agent-Workspace', 'ChatHistory', 'derived', 'live', 'rehydration');
  if (!existsSync(directory)) {
    return { reportCount: 0 } satisfies RehydrationTelemetry;
  }

  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      name,
      fullPath: path.join(directory, name),
      mtime: statSync(path.join(directory, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (files.length === 0) {
    return { reportCount: 0 } satisfies RehydrationTelemetry;
  }

  const latest = files[0];
  try {
    const payload = JSON.parse(readFileSync(latest.fullPath, 'utf8')) as {
      generatedAt?: string;
      transcriptPath?: string;
      autosummaryEvents?: unknown[];
      lastPlan?: { lines?: unknown[] };
      recentCommands?: unknown[];
    };

    return {
      reportCount: files.length,
      latestReport: {
        generatedAt: payload.generatedAt ?? new Date(latest.mtime).toISOString(),
        transcriptPath: payload.transcriptPath ?? latest.fullPath,
        autosummaryEventCount: Array.isArray(payload.autosummaryEvents) ? payload.autosummaryEvents.length : 0,
        planLineCount: Array.isArray(payload.lastPlan?.lines) ? payload.lastPlan!.lines.length : 0,
        recentCommandCount: Array.isArray(payload.recentCommands) ? payload.recentCommands.length : 0,
      },
    } satisfies RehydrationTelemetry;
  } catch (error) {
    console.warn(`Failed to parse rehydration report ${latest.fullPath}:`, error);
    return {
      reportCount: files.length,
    } satisfies RehydrationTelemetry;
  }
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0.0%';
  return `${(value * 100).toFixed(1)}%`;
}

function formatTimestamp(value?: number): string {
  if (!value) return '—';
  return new Date(value).toISOString();
}
