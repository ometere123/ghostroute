// Route draft assembly and question resolution. Pure and deterministic, no I/O.
//
// RouteDraft is the stable hand-off shape of the compiler:
//
//   { checkpoints: CheckpointCandidate[],          // in route order (array order)
//     landmarks: CandidateLandmark[],              // in order of appearance
//     clarificationQuestions: ClarificationQuestion[] }
//
// Any compiler (this rule-based one, or a future AI-assisted one) may produce
// that shape. `assembleDraft`, `resolveQuestion`, `hasBlockingQuestions` and
// `isPublishReady` only read the draft, so they work on either source.
//
// Rules this module enforces:
// - A question is RESOLVED only when it carries a valid author answer: a
//   proposed answer chosen as-is, or free text of at least 3 characters.
//   Anything else is treated as UNRESOLVED and keeps blocking publication.
// - An answer is applied only where it is unambiguous:
//   * LANDMARK question: the landmark (and its matching cue) takes the author's
//     wording and becomes High confidence, because the author confirmed it.
//   * CHECKPOINT question: if the checkpoint has no instruction, the answer
//     becomes the instruction. Otherwise the answer is only recorded on the
//     question. The compiler never guesses which part of a step the answer
//     corrects; the editor applies it, and the publish gate still checks the
//     result.
// - Re-assembly is idempotent: assembling an assembled draft changes nothing.

import {
  MAX_DESCRIPTION_LENGTH,
  MIN_FREE_TEXT_ANSWER_LENGTH,
} from "../schemas/index";
import { validateGraph } from "../graph/validator";
import type {
  CandidateLandmark,
  CheckpointCandidate,
  ClarificationQuestion,
  RouteDraft,
} from "../types/index";

/** Longest answer accepted for any question (it can become a landmark description). */
export const MAX_ANSWER_LENGTH = MAX_DESCRIPTION_LENGTH;

export type AnswerProblem = "ANSWER_TOO_SHORT" | "ANSWER_TOO_LONG";

/**
 * Checks an author answer. Returns the trimmed answer, or the problem.
 * A proposed answer picked as-is is always accepted; free text needs 3+ characters.
 */
export function checkAnswer(
  question: Pick<ClarificationQuestion, "proposedAnswers">,
  answer: string,
): { ok: true; answer: string } | { ok: false; problem: AnswerProblem } {
  const trimmed = answer.trim();
  const picked = (question.proposedAnswers ?? []).some((p) => p.trim() === trimmed) && trimmed.length > 0;
  if (!picked && trimmed.length < MIN_FREE_TEXT_ANSWER_LENGTH) return { ok: false, problem: "ANSWER_TOO_SHORT" };
  if (trimmed.length > MAX_ANSWER_LENGTH) return { ok: false, problem: "ANSWER_TOO_LONG" };
  return { ok: true, answer: trimmed };
}

/** Makes every question's status honest: RESOLVED only with a valid answer. */
function normalizeQuestion(q: ClarificationQuestion): ClarificationQuestion {
  const { answer: _answer, ...rest } = q;
  if (q.status === "RESOLVED" && q.answer !== undefined) {
    const checked = checkAnswer(q, q.answer);
    if (checked.ok) return { ...rest, status: "RESOLVED", answer: checked.answer };
  }
  return { ...rest, status: "UNRESOLVED" };
}

/**
 * Builds a RouteDraft from candidates, landmarks and questions, applying every
 * resolved question's answer. Inputs are not modified.
 */
export function assembleDraft(
  candidates: readonly CheckpointCandidate[],
  landmarks: readonly CandidateLandmark[],
  questions: readonly ClarificationQuestion[],
): RouteDraft {
  const normalized = questions.map(normalizeQuestion);
  const answerByTarget = new Map<string, string>();
  for (const q of normalized) {
    if (q.status === "RESOLVED" && q.answer !== undefined) {
      answerByTarget.set(`${q.targetType}:${q.targetId}`, q.answer);
    }
  }

  const outLandmarks = landmarks.map((l): CandidateLandmark => {
    const answer = answerByTarget.get(`LANDMARK:${l.id}`);
    return answer === undefined ? { ...l } : { ...l, description: answer, confidence: "High" };
  });
  const landmarkAnswer = new Map(
    landmarks.flatMap((l) => {
      const a = answerByTarget.get(`LANDMARK:${l.id}`);
      return a === undefined ? [] : [[l.id, a] as const];
    }),
  );

  const outCheckpoints = candidates.map((c): CheckpointCandidate => {
    const answer = answerByTarget.get(`CHECKPOINT:${c.id}`);
    const instruction = c.instruction.trim().length === 0 && answer !== undefined ? answer : c.instruction;
    // A cue shares its id with the landmark it came from, so the author's
    // landmark answer reaches the checkpoint that shows it.
    const landmarkCues = c.landmarkCues.map((cue) => {
      const a = landmarkAnswer.get(cue.id);
      return a === undefined ? { ...cue } : { ...cue, description: a };
    });
    return { ...c, instruction, landmarkCues };
  });

  return { checkpoints: outCheckpoints, landmarks: outLandmarks, clarificationQuestions: normalized };
}

export type ResolveQuestionResult =
  | { readonly ok: true; readonly draft: RouteDraft }
  | {
      readonly ok: false;
      readonly reason: "QUESTION_NOT_FOUND" | AnswerProblem;
      /** Plain-language text for the author. */
      readonly message: string;
    };

/**
 * Resolves one question with the author's answer and re-assembles the draft.
 * Free text must be at least 3 characters after trimming; a proposed answer
 * chosen as written is accepted. A failed call returns the reason and leaves
 * the draft untouched. Answering again replaces an earlier answer.
 */
export function resolveQuestion(draft: RouteDraft, questionId: string, answer: string): ResolveQuestionResult {
  const question = draft.clarificationQuestions.find((q) => q.id === questionId);
  if (question === undefined) {
    return { ok: false, reason: "QUESTION_NOT_FOUND", message: "That question is not part of this route." };
  }
  const checked = checkAnswer(question, answer);
  if (!checked.ok) {
    return {
      ok: false,
      reason: checked.problem,
      message:
        checked.problem === "ANSWER_TOO_SHORT"
          ? `Please write at least ${MIN_FREE_TEXT_ANSWER_LENGTH} characters, or pick one of the suggested answers.`
          : `Please keep your answer to ${MAX_ANSWER_LENGTH} characters or fewer.`,
    };
  }
  const questions = draft.clarificationQuestions.map((q): ClarificationQuestion =>
    q.id === questionId ? { ...q, status: "RESOLVED", answer: checked.answer } : q,
  );
  return { ok: true, draft: assembleDraft(draft.checkpoints, draft.landmarks, questions) };
}

/** True while any question is not validly resolved. Such a draft cannot be published. */
export function hasBlockingQuestions(draft: RouteDraft): boolean {
  return draft.clarificationQuestions.some((q) => normalizeQuestion(q).status !== "RESOLVED");
}

/**
 * True only when no question blocks AND the checkpoints pass the route graph
 * rules (2+ checkpoints, each with an instruction and a landmark cue).
 */
export function isPublishReady(draft: RouteDraft): boolean {
  return !hasBlockingQuestions(draft) && validateGraph(draft.checkpoints).valid;
}
