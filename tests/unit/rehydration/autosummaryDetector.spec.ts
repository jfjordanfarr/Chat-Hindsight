import { describe, expect, test } from 'vitest';
import { detectAutosummaryEvents } from '../../../packages/core/src/rehydration/autosummaryDetector.js';

const SAMPLE_TRANSCRIPT = `GitHub Copilot: **Plan**
1. Do something

Summarized conversation history

GitHub Copilot: Read [](file:///some/path)

User: Thanks!

GitHub Copilot: Summarizing conversation history...
`;

describe('detectAutosummaryEvents', () => {
  test('detects lines containing autosummarization markers', () => {
    const events = detectAutosummaryEvents(SAMPLE_TRANSCRIPT, 1);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ lineNumber: 4 });
    expect(events[1]).toMatchObject({ lineNumber: 10 });
    expect(events[0].surroundingLines).toEqual(['', 'Summarized conversation history', '']);
    expect(events[1]?.surroundingLines).toContain('GitHub Copilot: Summarizing conversation history...');
  });

  test('returns empty array when transcript lacks marker', () => {
    const events = detectAutosummaryEvents('Just a normal conversation');
    expect(events).toHaveLength(0);
  });
});
