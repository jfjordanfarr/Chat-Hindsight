import { describe, expect, it, beforeEach } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateRehydrationReport,
  persistRehydrationReport,
  type RehydrationReport,
} from '@chat-hindsight/core/rehydration/reportGenerator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(__dirname, '../../fixtures/rehydration/sample-session.json');

describe('generateRehydrationReport', () => {
  it('produces autosummary metadata and command statuses from raw sessions', async () => {
    const { report } = await generateRehydrationReport({
      rawPath: FIXTURE,
      conversationLimit: 50,
    });

    expect(report.transcriptFormat).toBe('raw-json');
    expect(report.session?.sessionId).toBe('sample-session');
    expect(report.autosummaryEvents).toHaveLength(1);
    expect(report.autosummaryEvents[0]?.surroundingLines.join('\n')).toContain('Summarized conversation history');

    expect(report.recentCommands).toHaveLength(2);
    const [first, second] = report.recentCommands;
    expect(first.command).toContain('npm run test');
    expect(first.status).toBe('failure');
    expect(first.exitCode).toBe(1);
    expect(second.status).toBe('success');
    expect(second.exitCode).toBe(0);
    expect(report.conversation.includedLineCount).toBeGreaterThan(0);
    expect(report.rehydrationGuidance).toMatch(/Detected 1 autosummary event/);
    expect(report.rehydrationPrompt.commandCount).toBe(report.recentCommands.length);
    expect(report.rehydrationPrompt.text).toContain('Autosummary detected');
    expect(report.replayTimeline.length).toBeGreaterThan(0);
    expect(report.artifactHealth.commandStatus.total).toBe(report.recentCommands.length);
  });

  it('respects conversation limit when slicing transcript lines', async () => {
    const { report } = await generateRehydrationReport({
      rawPath: FIXTURE,
      conversationLimit: 6,
    });

    expect(report.conversation.includedLineCount).toBeLessThanOrEqual(6);
    expect(report.conversation.truncated).toBe(true);
    expect(report.rehydrationGuidance).toContain('prioritize the final');
    expect(report.rehydrationPrompt.conversationRange.truncated).toBe(true);
  });
});

describe('persistRehydrationReport', () => {
  let tempDir: string;
  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'rehydration-report-'));
  });

  it('writes report JSON to the requested directory', async () => {
    const fixedNow = () => new Date('2025-11-18T20:00:00Z');
    const { report } = await generateRehydrationReport({ rawPath: FIXTURE, now: fixedNow });
    const outputPath = await persistRehydrationReport(report, {
      outputDir: tempDir,
      fileBasename: 'test-report.json',
    });

    expect(path.basename(outputPath)).toBe('test-report.json');
    const raw = await readFile(outputPath, 'utf8');
    const parsed = JSON.parse(raw) as RehydrationReport;
    expect(parsed.generatedAt).toBe(report.generatedAt);
    expect(parsed.autosummaryEvents).toHaveLength(report.autosummaryEvents.length);
  });
});
