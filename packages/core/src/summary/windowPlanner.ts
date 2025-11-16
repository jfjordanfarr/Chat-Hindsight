import { createHash } from 'node:crypto';
import type { ParsedPromptTurn, PromptRole } from '../types/copilot.js';
import type { ViewFocus } from '../repositories/viewRepository.js';

export interface WindowPlannerOptions {
  sessionId: string;
  viewId: string;
  focus: ViewFocus;
  windowRadius: number;
}

export interface NarrativeQuote {
  role: PromptRole;
  text: string;
  turnIndex: number;
  timestamp: number;
}

export interface NarrativeWindowPlan {
  id: string;
  sessionId: string;
  viewId: string;
  windowStart: number;
  windowEnd: number;
  windowIndex: number;
  summaryMarkdown: string;
  quotes: NarrativeQuote[];
}

export function planNarrativeWindows(turns: ParsedPromptTurn[], options: WindowPlannerOptions): NarrativeWindowPlan[] {
  const radius = Math.max(0, options.windowRadius);
  const lastIndex = turns.length - 1;
  const userTurns = turns.filter((turn) => turn.role === 'user');
  const windows: NarrativeWindowPlan[] = [];

  userTurns.forEach((pivot, pivotIndex) => {
    const windowStart = Math.max(0, pivot.turnIndex - radius);
    let windowEnd = Math.min(lastIndex, pivot.turnIndex + radius);
    if (pivot.turnIndex + 1 <= lastIndex) {
      windowEnd = Math.max(windowEnd, pivot.turnIndex + 1);
    }

    const windowTurns = turns.filter((candidate) => candidate.turnIndex >= windowStart && candidate.turnIndex <= windowEnd);
    if (windowTurns.length === 0) {
      return;
    }

    const quotes = buildQuotes(windowTurns);
    if (quotes.length === 0) {
      return;
    }

    const summaryMarkdown = buildMarkdownBlock(quotes, options.focus, pivotIndex + 1, pivot.timestamp);
    windows.push({
      id: deterministicWindowId(options.sessionId, options.viewId, windowStart, windowEnd),
      sessionId: options.sessionId,
      viewId: options.viewId,
      windowStart,
      windowEnd,
      windowIndex: pivotIndex + 1,
      summaryMarkdown,
      quotes,
    });
  });

  return windows;
}

function buildQuotes(turns: ParsedPromptTurn[]): NarrativeQuote[] {
  return turns
    .filter((turn) => Boolean(turn.text?.trim()))
    .map((turn) => ({
      role: turn.role,
      text: normalizeWhitespace(turn.text),
      turnIndex: turn.turnIndex,
      timestamp: turn.timestamp,
    }));
}

function buildMarkdownBlock(quotes: NarrativeQuote[], focus: ViewFocus, windowNumber: number, pivotTimestamp: number): string {
  const headerLabel = buildHeaderLabel(focus, pivotTimestamp, quotes[0]?.text ?? '');
  const lines = [`#### Window ${windowNumber}: ${headerLabel}`];
  for (const quote of quotes) {
    const roleLabel = quote.role === 'user' ? 'User' : 'Copilot';
    const text = truncateText(quote.text, focus === 'instructions' ? 240 : 160);
    lines.push(`- **${roleLabel}**: ${text}`);
  }
  return lines.join('\n');
}

function buildHeaderLabel(focus: ViewFocus, pivotTimestamp: number, pivotText: string): string {
  const baseText = truncateText(pivotText || 'Conversation snippet', 72);
  if (focus === 'chronology') {
    return `${new Date(pivotTimestamp).toISOString()} • ${baseText}`;
  }
  if (focus === 'alerts') {
    return `Action Needed • ${baseText}`;
  }
  if (focus === 'research') {
    return `Insight • ${baseText}`;
  }
  return baseText;
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function deterministicWindowId(sessionId: string, viewId: string, start: number, end: number): string {
  return createHash('sha1').update(`${sessionId}:${viewId}:${start}:${end}`).digest('hex');
}
