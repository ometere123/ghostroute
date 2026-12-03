import {
  MAX_CHECKPOINTS,
  MAX_CUES_PER_CHECKPOINT,
  MAX_DESCRIPTION_LENGTH,
  MAX_INSTRUCTION_LENGTH,
  assembleDraft,
  compile,
  deterministicUuid,
  generateClarificationQuestions,
  type Ambiguity,
  type CandidateLandmark,
  type CheckpointCandidate,
  type ClarificationQuestion,
  type RouteDraft,
} from "@ghostroute/core";
import { z } from "zod";

/**
 * Converts raw model JSON into a RouteDraft (Requirements 24.3 to 24.6).
 *
 * Grounding rule: every instruction, landmark and recovery text in the draft is a verbatim
 * substring of the author's input. Items whose `sourceText` is not a verbatim substring are dropped.
 * The model's own wording is never copied into the draft. No anchors are ever produced.
 *
 * Gate rule: every issue the model reports, every Low-confidence landmark and every step without a
 * landmark becomes an UNRESOLVED question. The deterministic compiler's questions are all kept
 * (re-targeted onto the AI checkpoints by text position), so the AI can only add clarity.
 */

export const AI_PROMPT_VERSION = "v1";

const Confidence = z.enum(["High", "Medium", "Low"]);
const IssueKind = z.enum(["ambiguity", "contradiction", "missing_info"]);

const TopLevel = z.object({ steps: z.array(z.unknown()), issues: z.array(z.unknown()).optional() });
const LandmarkItem = z.object({ sourceText: z.string(), confidence: Confidence });
const StepItem = z.object({
  sourceText: z.string(),
  landmarks: z.array(z.unknown()).optional(),
  recoverySourceText: z.string().nullable().optional(),
});
const IssueItem = z.object({ kind: IssueKind, sourceText: z.string() });

export interface ConvertResult {
  readonly draft: RouteDraft;
  /** Items dropped because they were malformed or not verbatim in the input. */
  readonly dropped: number;
}

interface Span {
  start: number;
  end: number;
}

const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s);

function overlap(a: Span, b: Span): number {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start);
}

/** Best item for a span: largest overlap, else smallest gap. */
function nearest<T extends { span: Span }>(items: readonly T[], span: Span): T | undefined {
  let best: T | undefined;
  let bestScore = -Infinity;
  for (const it of items) {
    const ov = overlap(it.span, span);
    const gap = ov > 0 ? 0 : Math.max(it.span.start - span.end, span.start - it.span.end, 0);
    const score = ov > 0 ? ov : -gap;
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}

/** Locate `needle` at or after `from`, else anywhere. -1 if absent. */
function locate(text: string, needle: string, from: number): number {
  const i = text.indexOf(needle, from);
  return i >= 0 ? i : text.indexOf(needle);
}

/** Returns null when the output is unusable (not an object with steps, or no valid step survives). */
export function convertAiOutput(text: string, raw: unknown): ConvertResult | null {
  const top = TopLevel.safeParse(raw);
  if (!top.success) return null;
  let dropped = 0;

  // ---- steps and landmarks
  interface Step {
    id: string;
    span: Span;
    instruction: string;
    recovery?: string;
    landmarks: { id: string; span: Span; description: string; confidence: "High" | "Medium" | "Low" }[];
  }
  const steps: Step[] = [];
  let cursor = 0;
  for (const item of top.data.steps) {
    const p = StepItem.safeParse(item);
    const src = p.success ? p.data.sourceText.trim() : "";
    const start = src.length > 0 ? locate(text, src, cursor) : -1;
    if (!p.success || start < 0 || steps.length >= MAX_CHECKPOINTS) {
      dropped++;
      continue;
    }
    cursor = start + src.length;
    const i = steps.length;
    const step: Step = {
      id: deterministicUuid("ai-checkpoint", `${i}:${start}`),
      span: { start, end: start + src.length },
      instruction: clip(src, MAX_INSTRUCTION_LENGTH),
      landmarks: [],
    };
    const rec = p.data.recoverySourceText?.trim();
    if (rec && text.includes(rec)) step.recovery = clip(rec, MAX_INSTRUCTION_LENGTH);
    else if (rec) dropped++;
    for (const lm of p.data.landmarks ?? []) {
      const lp = LandmarkItem.safeParse(lm);
      const lsrc = lp.success ? lp.data.sourceText.trim() : "";
      const ls = lsrc.length > 0 ? locate(text, lsrc, start) : -1;
      if (!lp.success || ls < 0 || step.landmarks.length >= MAX_CUES_PER_CHECKPOINT) {
        dropped++;
        continue;
      }
      step.landmarks.push({
        id: deterministicUuid("ai-landmark", `${i}:${step.landmarks.length}:${ls}`),
        span: { start: ls, end: ls + lsrc.length },
        description: clip(lsrc, MAX_DESCRIPTION_LENGTH),
        confidence: lp.data.confidence,
      });
    }
    steps.push(step);
  }
  if (steps.length === 0) return null;

  const checkpoints: CheckpointCandidate[] = steps.map((s) => ({
    id: s.id,
    instruction: s.instruction,
    landmarkCues: s.landmarks.map((l) => ({ id: l.id, description: l.description })),
    ...(s.recovery !== undefined ? { recoveryInstructions: s.recovery } : {}),
  }));
  const landmarks: CandidateLandmark[] = steps.flatMap((s) =>
    s.landmarks.map((l) => ({ id: l.id, description: l.description, confidence: l.confidence })),
  );
  const cpSpans = steps.map((s) => ({ id: s.id, span: s.span }));
  const lmSpans = steps.flatMap((s) => s.landmarks.map((l) => ({ id: l.id, span: l.span })));

  // ---- AI-raised ambiguities (all become UNRESOLVED questions)
  const ambiguities = new Map<string, Ambiguity>();
  const add = (a: Ambiguity): void => {
    ambiguities.set(a.id, a);
  };
  for (const item of top.data.issues ?? []) {
    const p = IssueItem.safeParse(item);
    const src = p.success ? p.data.sourceText.trim() : "";
    const start = src.length > 0 ? text.indexOf(src) : -1;
    if (!p.success || start < 0) {
      dropped++;
      continue;
    }
    const target = nearest(cpSpans, { start, end: start + src.length });
    if (!target) continue;
    const reason =
      p.data.kind === "contradiction"
        ? "CONTRADICTORY_ACTIONS"
        : p.data.kind === "missing_info"
          ? "MISSING_DIRECTION"
          : "VAGUE_PHRASE";
    add({
      id: deterministicUuid("ai-ambiguity", `${p.data.kind}:${start}:${src.length}`),
      type: p.data.kind === "contradiction" ? "Contradiction" : p.data.kind === "missing_info" ? "Gap" : "LowConfidence",
      reason,
      targetType: "CHECKPOINT",
      targetId: target.id,
      relatedIds: [],
      excerpts: [clip(src, MAX_INSTRUCTION_LENGTH)],
    });
  }
  for (const s of steps) {
    for (const l of s.landmarks) {
      if (l.confidence !== "Low") continue;
      add({
        id: deterministicUuid("ai-ambiguity", `low:${l.id}`),
        type: "LowConfidence",
        reason: "LOW_CONFIDENCE",
        targetType: "LANDMARK",
        targetId: l.id,
        relatedIds: [],
        excerpts: [l.description],
      });
    }
    if (s.landmarks.length === 0) {
      add({
        id: deterministicUuid("ai-ambiguity", `nolandmark:${s.id}`),
        type: "Gap",
        reason: "NO_INSTRUCTION",
        targetType: "CHECKPOINT",
        targetId: s.id,
        relatedIds: [],
        excerpts: [s.instruction],
      });
    }
  }
  const aiQuestions = generateClarificationQuestions([...ambiguities.values()]);

  // ---- deterministic questions are never removed; re-target them onto AI items by text position
  const det = compile({ text });
  const detCp = new Map((det.sourceMap?.checkpoints ?? []).map((c) => [c.id, c.span]));
  const detLm = new Map((det.sourceMap?.landmarks ?? []).map((l) => [l.id, l.span]));
  const detQuestions: ClarificationQuestion[] = det.draft.clarificationQuestions.map((q) => {
    const span =
      (q.targetType === "LANDMARK" ? detLm.get(q.targetId) : detCp.get(q.targetId)) ?? { start: 0, end: 0 };
    if (q.targetType === "LANDMARK") {
      const lm = nearest(lmSpans, span);
      if (lm && overlap(lm.span, span) > 0) return { ...q, targetId: lm.id, status: "UNRESOLVED" };
    }
    const cp = nearest(cpSpans, span) ?? cpSpans[0];
    return { ...q, targetType: "CHECKPOINT", targetId: (cp as { id: string }).id, status: "UNRESOLVED" };
  });

  const draft = assembleDraft(checkpoints, landmarks, [...detQuestions, ...aiQuestions]);
  return { draft, dropped };
}
