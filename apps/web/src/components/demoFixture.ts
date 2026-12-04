// Bundled SYNTHETIC demo route. Invented names only; it describes no real place.
import type { ClarificationQuestion } from '@ghostroute/core';

export const DEMO_ROUTE_ID = '00000000-0000-4000-8000-00000000d3a0';

export interface DemoCheckpoint {
  id: string;
  instruction: string;
  landmarkCues: ReadonlyArray<{ id: string; description: string }>;
  recoveryInstructions?: string;
}

export const DEMO_ROUTE_NAME = 'Sample walk to the Blue Gate Kiosk';

export const DEMO_CHECKPOINTS: readonly DemoCheckpoint[] = [
  {
    id: 'demo-cp-1',
    instruction: 'Start at the big mango tree and walk toward the blue gate.',
    landmarkCues: [{ id: 'demo-cue-1', description: 'Big mango tree' }],
  },
  {
    id: 'demo-cp-2',
    instruction: 'Pass the blue gate and keep going until you reach the kiosk.',
    landmarkCues: [{ id: 'demo-cue-2', description: 'Blue gate' }],
  },
  {
    id: 'demo-cp-3',
    instruction: 'Stop at the kiosk with the red awning.',
    landmarkCues: [{ id: 'demo-cue-3', description: 'Kiosk with a red awning' }],
    recoveryInstructions: 'The sample author says: ask the person at the kiosk next door where the red awning is.',
  },
];

/** Shown before checkpoint 2 can be confirmed. Only the visitor's own choice resolves it. */
export const DEMO_QUESTION: ClarificationQuestion = {
  id: 'demo-question-1',
  text: 'Which gate did you mean: the blue one or the green one?',
  targetType: 'LANDMARK',
  targetId: 'demo-cue-2',
  status: 'UNRESOLVED',
  proposedAnswers: ['The blue gate', 'The green gate'],
};

/** Index of the checkpoint that carries the clarification step. */
export const DEMO_QUESTION_CHECKPOINT = 1;
