// Pure preview model (Requirement 4.6). Steps follow the checkpoint array order exactly;
// text is copied unmodified. No fallback text is injected: the author sees what they wrote.
import type { Checkpoint } from "../types/index";

export interface PreviewStep {
  /** Zero-based position in the checkpoint array. */
  index: number;
  id: string;
  instruction: string;
  landmarkCues: Array<{ id: string; description: string }>;
  /** Present only when the checkpoint has recovery instructions. */
  recoveryInstructions?: string;
}

export function buildPreviewSteps(checkpoints: readonly Checkpoint[]): PreviewStep[] {
  return checkpoints.map((cp, index) => {
    const step: PreviewStep = {
      index,
      id: cp.id,
      instruction: cp.instruction,
      landmarkCues: cp.landmarkCues.map((c) => ({ id: c.id, description: c.description })),
    };
    if (cp.recoveryInstructions !== undefined) step.recoveryInstructions = cp.recoveryInstructions;
    return step;
  });
}
