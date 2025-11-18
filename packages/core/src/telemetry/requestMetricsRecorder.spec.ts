import { describe, expect, it } from 'vitest';
import { deriveCommandSignature } from './requestMetricsRecorder.js';

describe('deriveCommandSignature', () => {
  it('extracts colon-delimited command text when no other hints exist', () => {
    const prompt = 'One more time: uv pip install speckit';

    const signature = deriveCommandSignature(prompt);

    expect(signature).toBe('uv pip install speckit');
  });

  it('still prefers fenced command blocks over colon heuristics', () => {
    const prompt = 'Try running:\n```\nnpm run test\n```\nOne more time: uv pip install speckit';

    const signature = deriveCommandSignature(prompt);

    expect(signature).toBe('npm run test');
  });
});
