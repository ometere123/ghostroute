// Synthetic drafts for the task 25 tests. Made-up places only.
import type { DraftState } from '../../store/draftStore';
import type { RouteDraft } from '@ghostroute/core';

export const Q1 = '00000000-0000-4000-8000-0000000000a1';
export const CP1 = '00000000-0000-4000-8000-0000000000b1';
export const CP2 = '00000000-0000-4000-8000-0000000000b2';
export const CUE1 = '00000000-0000-4000-8000-0000000000c1';

export const DIRECTIONS = 'Start at the blue gate. Turn left at the big tree. Stop at the yellow kiosk.';

/** Two checkpoints. The second is blank and one question is open, so the gate lists three categories. */
export const BLOCKED_DRAFT: RouteDraft = {
  checkpoints: [
    { id: CP1, instruction: 'Start at the blue gate.', landmarkCues: [{ id: CUE1, description: 'blue gate' }] },
    { id: CP2, instruction: '', landmarkCues: [] },
  ],
  landmarks: [{ id: CUE1, description: 'big tree', confidence: 'Low' }],
  clarificationQuestions: [
    {
      id: Q1,
      text: 'Is "big tree" specific enough for a traveler to recognise?',
      targetType: 'LANDMARK',
      targetId: CUE1,
      status: 'UNRESOLVED',
      proposedAnswers: ['big tree'],
    },
  ],
};

export const VALID_DRAFT: RouteDraft = {
  checkpoints: [
    { id: CP1, instruction: 'Start at the blue gate.', landmarkCues: [{ id: CUE1, description: 'blue gate' }] },
    {
      id: CP2,
      instruction: 'Stop at the yellow kiosk.',
      landmarkCues: [{ id: '00000000-0000-4000-8000-0000000000c2', description: 'yellow kiosk' }],
    },
  ],
  landmarks: [],
  clarificationQuestions: [],
};

export const stateFor = (draft: RouteDraft): DraftState => ({
  text: DIRECTIONS,
  routeName: '',
  draft,
  source: 'local',
  fallbackReason: null,
});
