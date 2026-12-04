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

/** Keys that carry a position. AI never supplies geography (Requirement 6.7). */
const COORDINATE_KEYS = ["lat", "lng", "lon", "latitude", "longitude", "coordinates", "coords", "anchor", "location", "position", "geometry"];

function hasCoordinates(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  const rec = item as Record<string, unknown>;
  return COORDINATE_KEYS.some((k) => k in rec);
}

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

/** Text between a step and an adjacent recovery clause may only be whitespace or punctuation. */
const CLAUSE_GAP = /^[\s.,;:!?\-\u2013\u2014]*$/;

const quoteOf = (s: string): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return `"${flat.length > 120 ? `${flat.slice(0, 120)}\u2026` : flat}"`;
};

/**
 * Locate a recovery text for a step: inside the step span, else the first occurrence after the step
 * separated from it only by whitespace or punctuation (the immediately adjacent clause).
 */
function locateRecovery(text: string, rec: string, step: Span): Span | null {
  const inside = text.indexOf(rec, step.start);
  if (inside >= 0 && inside + rec.length <= step.end) return { start: inside, end: inside + rec.length };
  const after = text.indexOf(rec, step.end);
  if (after >= 0 && CLAUSE_GAP.test(text.slice(step.end, after))) return { start: after, end: after + rec.length };
  return null;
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
    recoverySpan?: Span;
  }
  /** Steps the model returned out of order: dropped, and the author is asked about each. */
  const outOfOrder: { afterStepId: string; excerpt: string; start: number }[] = [];
  const steps: Step[] = [];
  /** Steps whose AI output carried coordinates. Dropped, and the place stays unresolved. */
  const coordSteps: string[] = [];
  let cursor = 0;
  for (const item of top.data.steps) {
    const p = StepItem.safeParse(item);
    const src = p.success ? p.data.sourceText.trim() : "";
    // Monotonic: a step must start at or after the end of the previous kept step.
    const start = src.length > 0 ? text.indexOf(src, cursor) : -1;
    if (p.success && src.length > 0 && start < 0 && steps.length > 0 && text.includes(src)) {
      const prev = steps[steps.length - 1] as Step;
      outOfOrder.push({ afterStepId: prev.id, excerpt: src, start: text.indexOf(src) });
      dropped++;
      continue;
    }
    if (!p.success || start < 0 || steps.length >= MAX_CHECKPOINTS) {
      dropped++;
      continue;
    }
    cursor = start + src.length;
    const i = steps.length;
    // Coordinates in the model output are discarded (zod strips them); the place is recorded as unresolved.
    let coordsDropped = hasCoordinates(item);
    const step: Step = {
      id: deterministicUuid("ai-checkpoint", `${i}:${start}`),
      span: { start, end: start + src.length },
      instruction: clip(src, MAX_INSTRUCTION_LENGTH),
      landmarks: [],
    };
    const rec = p.data.recoverySourceText?.trim();
    if (rec) {
      const rs = locateRecovery(text, rec, step.span);
      if (rs) {
        step.recovery = clip(rec, MAX_INSTRUCTION_LENGTH);
        step.recoverySpan = rs;
      } else dropped++;
    }
    for (const lm of p.data.landmarks ?? []) {
      if (hasCoordinates(lm)) coordsDropped = true;
      const lp = LandmarkItem.safeParse(lm);
      const lsrc = lp.success ? lp.data.sourceText.trim() : "";
      // A landmark must lie inside its own step span.
      const found = lsrc.length > 0 ? text.indexOf(lsrc, start) : -1;
      const ls = found >= 0 && found + lsrc.length <= step.span.end ? found : -1;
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
    if (coordsDropped) coordSteps.push(step.id);
  }
  if (steps.length === 0) return null;
  // An adjacent recovery clause must not run into another step.
  for (const s of steps) {
    if (s.recoverySpan === undefined) continue;
    const rs = s.recoverySpan;
    const inside = rs.start >= s.span.start && rs.end <= s.span.end;
    if (!inside && steps.some((o) => o !== s && overlap(o.span, rs) > 0)) {
      delete s.recovery;
      delete s.recoverySpan;
      dropped++;
    }
  }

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

  // Questions the AI path adds on its own (not ambiguities from the compiler).
  const extraQuestions: ClarificationQuestion[] = [];
  for (const o of outOfOrder) {
    extraQuestions.push({
      id: deterministicUuid("ai-question", `order:${o.start}:${o.excerpt.length}`),
      text: clip(
        `The AI read this step out of order and left it out: ${quoteOf(o.excerpt)}. Please add it where it belongs, or confirm it is not needed.`,
        MAX_INSTRUCTION_LENGTH,
      ),
      targetType: "CHECKPOINT",
      targetId: o.afterStepId,
      status: "UNRESOLVED",
    });
  }
  for (const id of coordSteps) {
    dropped++;
    extraQuestions.push({
      id: deterministicUuid("ai-question", `coords:${id}`),
      text: "The AI suggested a map position for this step. GhostRoute ignores it. Please confirm the place yourself.",
      targetType: "CHECKPOINT",
      targetId: id,
      status: "UNRESOLVED",
    });
  }
  for (const s of steps) {
    if (s.recovery === undefined) continue;
    extraQuestions.push({
      id: deterministicUuid("ai-question", `recovery:${s.id}`),
      text: clip(
        `The AI picked this as recovery advice for travelers who cannot find the landmark: ${quoteOf(s.recovery)}. Is that what you meant it to be? Confirm it, or write your own.`,
        MAX_INSTRUCTION_LENGTH,
      ),
      targetType: "CHECKPOINT",
      targetId: s.id,
      status: "UNRESOLVED",
      ...(s.recovery.length <= MAX_DESCRIPTION_LENGTH ? { proposedAnswers: [s.recovery] } : {}),
    });
  }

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

  const draft = assembleDraft(checkpoints, landmarks, [...detQuestions, ...aiQuestions, ...extraQuestions]);
  return { draft, dropped };
}
