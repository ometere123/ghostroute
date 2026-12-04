import { describe, expect, it } from 'vitest';
import {
  STALE_ROUTED_PATH_TEXT,
  humanizePublishFields,
  humanizePublishMessages,
  isStaleRoutedPathText,
} from './publishIssues';

describe('humanizePublishFields', () => {
  it('maps STALE_ROUTED_PATH to an actionable message without the raw prefix', () => {
    const out = humanizePublishFields([{ field: 'routedPath', message: 'STALE_ROUTED_PATH: recompute the route path.' }]);
    expect(out).toEqual([STALE_ROUTED_PATH_TEXT]);
    expect(isStaleRoutedPathText(out[0]!)).toBe(true);
  });

  it('lists affected checkpoints once for UNRESOLVED_QUESTIONS', () => {
    const out = humanizePublishFields([
      { field: 'checkpoints.2', message: 'UNRESOLVED_QUESTIONS: x' },
      { field: 'checkpoints.0', message: 'UNRESOLVED_QUESTIONS: x' },
    ]);
    expect(out).toEqual(['Answer the open questions about these landmarks: checkpoint 1, checkpoint 3.']);
  });

  it('leaves gate-category messages alone and is idempotent on stored text', () => {
    const out = humanizePublishFields([{ field: 'checkpoints.1', message: 'MISSING_INSTRUCTIONS: Add one.' }]);
    expect(out).toEqual(['MISSING_INSTRUCTIONS: Add one.']);
    expect(humanizePublishMessages(['STALE_ROUTED_PATH: x', STALE_ROUTED_PATH_TEXT])).toEqual([STALE_ROUTED_PATH_TEXT]);
  });
});
