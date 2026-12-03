import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CheckpointCandidate, ClarificationQuestion, RouteDraft } from "../types/index";
import { evaluatePublishGate } from "./publishGate";
import type { PublishBlockingCategory } from "./publishGate";

const word = fc.stringMatching(/^[a-z]{3,20}$/);

interface CpSpec {
  id: string;
  hasInstruction: boolean;
  cueIds: string[];
  /** When true, the first cue (if any) has a whitespace-only description. */
  blankCue: boolean;
}

const cpSpecs = fc
  .uniqueArray(fc.uuid(), { minLength: 2, maxLength: 6 })
  .chain((ids) =>
    fc.tuple(
      ...ids.map((id) =>
        fc.record({
          id: fc.constant(id),
          hasInstruction: fc.boolean(),
          cueIds: fc.uniqueArray(fc.uuid(), { minLength: 0, maxLength: 2 }),
          blankCue: fc.boolean(),
        }),
      ),
    ),
  );

const questionSpec = fc.record({
  id: fc.uuid(),
  targetId: fc.uuid(),
  resolved: fc.boolean(),
  answer: word,
});

function buildDraft(specs: CpSpec[], texts: string[], questions: ReturnType<typeof toQuestion>[]): RouteDraft {
  const checkpoints: CheckpointCandidate[] = specs.map((s, i) => ({
    id: s.id,
    instruction: s.hasInstruction ? texts[i % texts.length]! : "  ",
    landmarkCues: s.cueIds.map((id, j) => ({ id, description: s.blankCue && j === 0 ? "   " : texts[i % texts.length]! })),
  }));
  return { checkpoints, landmarks: [], clarificationQuestions: questions };
}

function toQuestion(q: { id: string; targetId: string; resolved: boolean; answer: string }): ClarificationQuestion {
  return {
    id: q.id,
    text: "Which gate?",
    targetType: "CHECKPOINT",
    targetId: q.targetId,
    status: q.resolved ? "RESOLVED" : "UNRESOLVED",
    ...(q.resolved ? { answer: q.answer } : {}),
  };
}

describe("evaluatePublishGate", () => {
  // Property 5: Publish gate invariant
  // **Validates: Requirements 3.4, 5.1, 5.2, 5.3**
  it("Property 5: any blocking issue disables publish and lists every applicable category", () => {
    fc.assert(
      fc.property(
        cpSpecs,
        fc.array(word, { minLength: 1, maxLength: 3 }),
        fc.array(questionSpec, { maxLength: 4 }),
        (specs, texts, qs) => {
          const draft = buildDraft(specs, texts, qs.map(toQuestion));
          const expected = new Set<PublishBlockingCategory>();
          if (qs.some((q) => !q.resolved)) expected.add("UNRESOLVED_QUESTIONS");
          if (specs.some((s) => !s.hasInstruction)) expected.add("MISSING_INSTRUCTIONS");
          if (specs.some((s) => s.cueIds.length === 0 || s.blankCue)) expected.add("MISSING_LANDMARK_CUES");

          const result = evaluatePublishGate(draft);
          expect(result.canPublish).toBe(expected.size === 0);
          expect(new Set(result.blockingCategories)).toEqual(expected);
          if (expected.size > 0) {
            expect(result.summary.length).toBeGreaterThan(0);
            for (const c of expected) expect(result.issues.some((i) => i.category === c)).toBe(true);
          } else {
            expect(result.blockingCategories).toEqual([]);
            expect(result.issues).toEqual([]);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it("Property 5: a fully valid draft can be published with no categories", () => {
    fc.assert(
      fc.property(
        cpSpecs,
        fc.array(word, { minLength: 1, maxLength: 3 }),
        fc.array(questionSpec, { maxLength: 4 }),
        fc.uuid(),
        (specs, texts, qs, extraCue) => {
          const valid = specs.map((s) => ({
            ...s,
            hasInstruction: true,
            blankCue: false,
            cueIds: s.cueIds.length > 0 ? s.cueIds : [extraCue],
          }));
          const draft = buildDraft(valid, texts, qs.map((q) => toQuestion({ ...q, resolved: true })));
          const result = evaluatePublishGate(draft);
          expect(result.canPublish).toBe(true);
          expect(result.blockingCategories).toEqual([]);
          expect(result.issues).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const cue = { id: "33333333-3333-4333-8333-333333333333", description: "blue gate" };

  it("blocks a single checkpoint route with TOO_FEW_CHECKPOINTS", () => {
    const r = evaluatePublishGate({
      checkpoints: [{ id: id1, instruction: "Walk on", landmarkCues: [cue] }],
      landmarks: [],
      clarificationQuestions: [],
    });
    expect(r.canPublish).toBe(false);
    expect(r.blockingCategories).toEqual(["TOO_FEW_CHECKPOINTS"]);
  });

  it("treats RESOLVED with a too-short answer as unresolved and points at the checkpoint", () => {
    const r = evaluatePublishGate({
      checkpoints: [
        { id: id1, instruction: "Walk on", landmarkCues: [cue] },
        { id: id2, instruction: "Stop", landmarkCues: [cue] },
      ],
      landmarks: [],
      clarificationQuestions: [
        { id: cue.id, text: "Which gate?", targetType: "CHECKPOINT", targetId: id2, status: "RESOLVED", answer: "ab" },
      ],
    });
    expect(r.canPublish).toBe(false);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ category: "UNRESOLVED_QUESTIONS", checkpointIndex: 1 });
  });

  it("reports per-checkpoint inline issues with their index", () => {
    const r = evaluatePublishGate({
      checkpoints: [
        { id: id1, instruction: "", landmarkCues: [cue] },
        { id: id2, instruction: "Stop", landmarkCues: [] },
      ],
      landmarks: [],
      clarificationQuestions: [],
    });
    expect(r.blockingCategories).toEqual(["MISSING_INSTRUCTIONS", "MISSING_LANDMARK_CUES"]);
    expect(r.issues.map((i) => [i.category, i.checkpointIndex])).toEqual([
      ["MISSING_INSTRUCTIONS", 0],
      ["MISSING_LANDMARK_CUES", 1],
    ]);
  });

  it("maps a whitespace-only landmark cue to MISSING_LANDMARK_CUES with an inline per-checkpoint message", () => {
    const r = evaluatePublishGate({
      checkpoints: [
        { id: id1, instruction: "Walk on", landmarkCues: [cue] },
        { id: id2, instruction: "Stop", landmarkCues: [{ id: cue.id, description: "   " }] },
      ],
      landmarks: [],
      clarificationQuestions: [],
    });
    expect(r.canPublish).toBe(false);
    expect(r.blockingCategories).toEqual(["MISSING_LANDMARK_CUES"]);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ category: "MISSING_LANDMARK_CUES", checkpointIndex: 1 });
    expect(r.issues[0]!.message).toContain("Checkpoint 2");
  });

  it("reports GRAPH_INVALID for a repeated checkpoint id", () => {
    const r = evaluatePublishGate({
      checkpoints: [
        { id: id1, instruction: "a b", landmarkCues: [cue] },
        { id: id1, instruction: "c d", landmarkCues: [cue] },
      ],
      landmarks: [],
      clarificationQuestions: [],
    });
    expect(r.canPublish).toBe(false);
    expect(r.blockingCategories).toContain("GRAPH_INVALID");
  });
});
