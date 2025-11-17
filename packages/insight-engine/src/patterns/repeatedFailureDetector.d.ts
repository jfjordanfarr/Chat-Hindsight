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
export declare class RepeatedFailureDetector {
    private readonly threshold;
    private readonly windowSessions;
    constructor(options: RepeatedFailureDetectorOptions);
    detect(events: FailureEvent[]): RepeatedFailureInsightCandidate[];
}
//# sourceMappingURL=repeatedFailureDetector.d.ts.map