import { readFile } from 'node:fs/promises';

export interface AutosummaryEvent {
  lineNumber: number;
  surroundingLines: string[];
}

const AUTOSUMMARY_PATTERN = /summariz(?:ed|ing) conversation history/i;

export async function detectAutosummaryEventsFromFile(filePath: string, windowSize = 3): Promise<AutosummaryEvent[]> {
  const raw = await readFile(filePath, 'utf8');
  return detectAutosummaryEvents(raw, windowSize);
}

export function detectAutosummaryEvents(transcript: string, windowSize = 3): AutosummaryEvent[] {
  const lines = transcript.split(/\r?\n/);
  const events: AutosummaryEvent[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line || !AUTOSUMMARY_PATTERN.test(line)) {
      continue;
    }

    const start = Math.max(0, index - windowSize);
    const end = Math.min(lines.length, index + windowSize + 1);
    const surroundingLines = lines.slice(start, end);

    events.push({
      lineNumber: index + 1,
      surroundingLines,
    });
  }

  return events;
}
