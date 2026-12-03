// Compiler entry point. Pure and deterministic: the same text always gives the
// same draft and the same ids. No I/O, clock or randomness.
//
// Pipeline: tokenize -> extractLandmarks -> parseInstructions ->
// detectAmbiguities -> generateClarificationQuestions -> assembleDraft.
//
// Stable contract: `CompilerOutput.draft` is a `RouteDraft` (see the Zod schema
// `RouteDraftSchema`). A future AI-assisted compiler must produce the same
// shape; it is then checked by the same engine (`assembleDraft`,
// `resolveQuestion`, `hasBlockingQuestions`, `isPublishReady`, `validateGraph`).
// `sourceMap` is an optional extra and not part of the RouteDraft contract.

import { MAX_INSTRUCTION_LENGTH } from "../schemas/index";
import type { Ambiguity, RouteDraft } from "../types/index";
import { detectAmbiguities } from "./ambiguityDetector";
import { generateClarificationQuestions } from "./clarificationGenerator";
import { checkpointIdFor, deterministicUuid, landmarkIdFor } from "./ids";
import { buildCheckpointCandidates, dropActionLandmarks, parseInstructions } from "./instructionParser";
import { extractLandmarks, toCandidateLandmark } from "./landmarkExtractor";
import type { SourceSpan } from "./landmarkExtractor";
import { assembleDraft } from "./routeDraftBuilder";
import { tokenize } from "./tokenizer";

export interface CompilerInput {
  /** The author's directions, as written. */
  text: string;
}

/** Where a draft item came from in the author's text (offsets into `CompilerInput.text`). */
export interface SourceMap {
  /** One entry per draft checkpoint, in the same order. */
  readonly checkpoints: readonly { readonly id: string; readonly span: SourceSpan }[];
  /** One entry per draft landmark, in the same order. */
  readonly landmarks: readonly { readonly id: string; readonly span: SourceSpan }[];
}

export interface CompilerOutput {
  draft: RouteDraft;
  /** Present for the rule-based compiler. Other compilers may omit it. */
  sourceMap?: SourceMap;
}

const clip = (s: string): string => (s.length > MAX_INSTRUCTION_LENGTH ? s.slice(0, MAX_INSTRUCTION_LENGTH) : s);

/**
 * Liveness (Requirement 1.4): text the compiler cannot read anything from
 * (blank, punctuation only, a greeting) still gets a question, so the author
 * is told instead of seeing an empty result.
 */
function fallbackAmbiguity(text: string, targetId: string): Ambiguity {
  const excerpt = clip(text.replace(/\s+/g, " ").trim());
  return {
    id: deterministicUuid("ambiguity", "no-readable-directions"),
    type: "UnsupportedInstruction",
    reason: "NO_INSTRUCTION",
    targetType: "CHECKPOINT",
    targetId,
    relatedIds: [],
    excerpts: [excerpt.length > 0 ? excerpt : "(empty)"],
  };
}

export function compile(input: CompilerInput): CompilerOutput {
  const stream = tokenize(input.text);
  const landmarks = dropActionLandmarks(stream, extractLandmarks(stream));
  const instructions = parseInstructions(stream, landmarks);
  const ambiguities = detectAmbiguities({ landmarks, instructions });

  let checkpoints = buildCheckpointCandidates(instructions, landmarks);
  const checkpointSpans = instructions.map((inst, i) => ({
    id: checkpoints[i]?.id ?? checkpointIdFor(inst.index, inst.span.start),
    span: inst.span,
  }));

  let allAmbiguities = ambiguities;
  if (landmarks.length === 0 && ambiguities.length === 0) {
    let target = checkpoints[0]?.id;
    if (target === undefined) {
      // Empty placeholder step for the question to point at. It has no
      // instruction and no cue, so it can never be published as is.
      target = checkpointIdFor(0, 0);
      checkpoints = [{ id: target, instruction: "", landmarkCues: [] }];
      checkpointSpans.push({ id: target, span: { start: 0, end: 0 } });
    }
    allAmbiguities = [fallbackAmbiguity(input.text, target)];
  }

  const questions = generateClarificationQuestions(allAmbiguities);
  const draft = assembleDraft(
    checkpoints,
    landmarks.map((l) => toCandidateLandmark(l, landmarkIdFor(l.index, l.span.start))),
    questions,
  );
  const sourceMap: SourceMap = {
    checkpoints: checkpointSpans,
    landmarks: landmarks.map((l) => ({ id: landmarkIdFor(l.index, l.span.start), span: l.span })),
  };
  return { draft, sourceMap };
}

export { generateClarificationQuestions } from "./clarificationGenerator";
export { deterministicUuid } from "./ids";
export {
  MAX_ANSWER_LENGTH,
  assembleDraft,
  checkAnswer,
  hasBlockingQuestions,
  isPublishReady,
  resolveQuestion,
} from "./routeDraftBuilder";
export type { AnswerProblem, ResolveQuestionResult } from "./routeDraftBuilder";
