export interface FailureEvent {
  sessionId: string;
  requestId: string;
  turnIndex: number;
  commandText: string;
  commandSignature: string;
  timestamp: number;
  reasons: string[];
}

export interface RepeatedFailureDetectorOptions {
  occurrenceThreshold: number;
  windowSessions: number;
}

export interface RepeatedFailureInsightCandidate {
  signature: string;
  commandText: string;
  occurrences: FailureEvent[];
  severity: 'warning' | 'error';
}

export class RepeatedFailureDetector {
  private readonly threshold: number;
  private readonly windowSessions: number;

  constructor(options: RepeatedFailureDetectorOptions) {
    this.threshold = Math.max(1, options.occurrenceThreshold);
    this.windowSessions = Math.max(1, options.windowSessions);
  }

  detect(events: FailureEvent[]): RepeatedFailureInsightCandidate[] {
    if (events.length === 0) {
      return [];
    }

    const grouped = new Map<string, FailureEvent[]>();
    for (const event of events) {
      if (!event.commandSignature) continue;
      const group = grouped.get(event.commandSignature) ?? [];
      group.push(event);
      grouped.set(event.commandSignature, group);
    }

    const candidates: RepeatedFailureInsightCandidate[] = [];
    for (const [signature, group] of grouped) {
      if (group.length < this.threshold) continue;
      const sorted = [...group].sort((a, b) => a.timestamp - b.timestamp);
      const sessionCount = new Set(sorted.map((event) => event.sessionId)).size;
      if (sessionCount > this.windowSessions) {
        continue;
      }
      const severity = sorted.some((event) => event.reasons.includes('undoStop') || event.reasons.includes('toolInvocation'))
        ? 'error'
        : 'warning';
      candidates.push({
        signature,
        commandText: sorted[sorted.length - 1]?.commandText ?? signature,
        occurrences: sorted,
        severity,
      });
    }

    return candidates;
  }
}
