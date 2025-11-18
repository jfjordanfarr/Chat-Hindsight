import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseCopilotSession } from '../../../packages/core/src/ingest/copilotSessionParser.js';
import {
  extractRecentCommandsFromMetrics,
  normalizeSessionToTranscript,
  NormalizedTranscript,
} from '../../../packages/core/src/rehydration/normalizedTranscript.js';

let transcript: NormalizedTranscript;

beforeAll(async () => {
  const fixturePath = path.resolve('tests/fixtures/rehydration/sample-session.json');
  const parsed = await parseCopilotSession(fixturePath);
  transcript = normalizeSessionToTranscript(parsed, fixturePath);
});

describe('normalizeSessionToTranscript', () => {
  it('renders speaker-prefixed lines for each turn', () => {
    expect(transcript.lines[0]).toBe('User: Check build status');
    expect(transcript.lines).toContain('GitHub Copilot: Summarized conversation history...');
    expect(transcript.lines).toContain('**Plan**');
  });

  it('records turn spans with associated request IDs', () => {
    const copilotSpan = transcript.turnSpans.find((span) => span.role === 'copilot' && span.requestId === 'r1');
    expect(copilotSpan).toBeTruthy();
    expect(copilotSpan?.startLine).toBeGreaterThan(0);
  });
});

describe('extractRecentCommandsFromMetrics', () => {
  it('extracts command entries with status derived from terminal exit codes', () => {
    const entries = extractRecentCommandsFromMetrics(transcript, {
      cutoffLine: Number.POSITIVE_INFINITY,
      windowSize: Number.POSITIVE_INFINITY,
    });

    expect(entries).toHaveLength(2);

    const [first, second] = entries;
    expect(first.command).toBe('npm run test');
    expect(first.status).toBe('failure');
    expect(first.exitCode).toBe(1);
    expect(first.statusSource).toBe('exit-code');
    expect(first.statusConfidence).toBe('high');
    expect(first.outputPreview).toContain('Tests failed.');

    expect(second.command).toBe('npm run test -- --watch');
    expect(second.status).toBe('success');
    expect(second.exitCode).toBe(0);
    expect(second.statusSource).toBe('exit-code');
    expect(second.statusConfidence).toBe('high');
    expect(second.autoApproveLabel).toBe('auto-approved');
  });

  it('respects window constraints when selecting recent commands', () => {
    const cutoffLine = transcript.lines.length;
    const tightWindowEntries = extractRecentCommandsFromMetrics(transcript, {
      cutoffLine,
      windowSize: 1,
    });

    expect(tightWindowEntries.length).toBeLessThan(2);
  });
});
