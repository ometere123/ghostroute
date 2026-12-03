// Publish gate (Requirements 3.4, 5.1, 5.2, 5.3). Pure and deterministic.
//
// One evaluation shared by the UI (ValidationGatePanel) and the API. It reuses
// `hasBlockingQuestions` and `validateGraph`, and only groups their findings.
import { validateGraph } from "../graph/validator";
import type { GraphErrorCode } from "../graph/validator";
import { hasBlockingQuestions } from "../compiler/routeDraftBuilder";
import type { RouteDraft } from "../types/index";

export type PublishBlockingCategory =
  | "UNRESOLVED_QUESTIONS"
  | "TOO_FEW_CHECKPOINTS"
  | "MISSING_INSTRUCTIONS"
  | "MISSING_LANDMARK_CUES"
  | "GRAPH_INVALID";

export interface PublishGateIssue {
  category: PublishBlockingCategory;
  /** Index of the offending checkpoint, or null for route-level issues. */
  checkpointIndex: number | null;
  message: string;
}

export interface PublishGateResult {
  canPublish: boolean;
  /** Every applicable category, in a fixed order. Empty when canPublish is true. */
  blockingCategories: PublishBlockingCategory[];
  issues: PublishGateIssue[];
  /** Plain-language summary for the top of the validation panel. */
  summary: string;
}

const CATEGORY_ORDER: readonly PublishBlockingCategory[] = [
  "UNRESOLVED_QUESTIONS",
  "TOO_FEW_CHECKPOINTS",
  "MISSING_INSTRUCTIONS",
  "MISSING_LANDMARK_CUES",
  "GRAPH_INVALID",
];

const CATEGORY_LABEL: Record<PublishBlockingCategory, string> = {
  UNRESOLVED_QUESTIONS: "unresolved clarification questions",
  TOO_FEW_CHECKPOINTS: "too few checkpoints",
  MISSING_INSTRUCTIONS: "checkpoints without an instruction",
  MISSING_LANDMARK_CUES: "checkpoints without a landmark cue",
  GRAPH_INVALID: "route order problems",
};

function categoryFor(code: GraphErrorCode): PublishBlockingCategory {
  switch (code) {
    case "TOO_FEW_CHECKPOINTS":
      return "TOO_FEW_CHECKPOINTS";
    case "EMPTY_INSTRUCTION":
      return "MISSING_INSTRUCTIONS";
    case "NO_LANDMARK_CUE":
    case "EMPTY_LANDMARK_CUE":
      return "MISSING_LANDMARK_CUES";
    default:
      return "GRAPH_INVALID";
  }
}

export function evaluatePublishGate(draft: RouteDraft): PublishGateResult {
  const issues: PublishGateIssue[] = [];

  if (hasBlockingQuestions(draft)) {
    const unresolved = draft.clarificationQuestions.filter(
      (q) => hasBlockingQuestions({ ...draft, clarificationQuestions: [q] }),
    );
    for (const q of unresolved) {
      let index = -1;
      if (q.targetType === "CHECKPOINT") {
        index = draft.checkpoints.findIndex((c) => c.id === q.targetId);
      } else {
        // A cue shares its id with the landmark it came from.
        index = draft.checkpoints.findIndex((c) => c.landmarkCues.some((cue) => cue.id === q.targetId));
      }
      issues.push({
        category: "UNRESOLVED_QUESTIONS",
        checkpointIndex: index >= 0 ? index : null,
        message: `Answer this question before publishing: ${q.text}`,
      });
    }
  }

  for (const e of validateGraph(draft.checkpoints).errors) {
    issues.push({ category: categoryFor(e.code), checkpointIndex: e.checkpointIndex, message: e.message });
  }

  const present = new Set(issues.map((i) => i.category));
  const blockingCategories = CATEGORY_ORDER.filter((c) => present.has(c));
  const canPublish = blockingCategories.length === 0;
  const summary = canPublish
    ? "Ready to publish."
    : `Cannot publish yet. Fix: ${blockingCategories.map((c) => CATEGORY_LABEL[c]).join(", ")}.`;

  return { canPublish, blockingCategories, issues, summary };
}
