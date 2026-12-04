// Geo gate: a resolved clarification must correspond to the flagged checkpoint or cue.
// Validates: Requirements 2 (ambiguity never silently resolved), geo-discovery 4.1.
import type { Checkpoint, ClarificationQuestion } from "@ghostroute/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkGeo } from "../handlers/routes";
import { sampleCheckpoints, uuid } from "./testkit";

const at = { accuracyM: 10, capturedAt: "2025-01-01T00:00:00.000Z", source: "manual" as const };
const flaggedAnchor = (): Checkpoint[] =>
  sampleCheckpoints.map((c, i) => ({
    ...c,
    anchor: { lat: 6.5 + i / 100, lng: 3.3, ...at, ...(i === 0 ? { provenance: "unresolved" as const } : {}) },
  }));
const flaggedCue = (): Checkpoint[] =>
  sampleCheckpoints.map((c, i) =>
    i === 0 ? { ...c, landmarkCues: c.landmarkCues.map((l, j) => (j === 0 ? { ...l, provenance: "ai-extracted" as const } : l)) } : c,
  ) as Checkpoint[];

const q = (over: Partial<ClarificationQuestion>): ClarificationQuestion => ({
  id: uuid(900),
  text: "Which place?",
  targetType: "CHECKPOINT",
  targetId: uuid(1),
  status: "RESOLVED",
  answer: "The blue one",
  ...over,
});
const passes = (cps: Checkpoint[], qs: ClarificationQuestion[]) => checkGeo(cps, qs, undefined) === null;

describe("clarification correspondence (geo gate)", () => {
  it("accepts a resolved question for the same checkpoint", () => {
    const cps = flaggedAnchor();
    expect(passes(cps, [q({ targetId: cps[0]!.id })])).toBe(true);
  });

  it("accepts a resolved cue question for the flagged cue", () => {
    const cps = flaggedCue();
    expect(passes(cps, [q({ targetType: "LANDMARK", targetId: cps[0]!.landmarkCues[0]!.id })])).toBe(true);
  });

  it("rejects a question for a different checkpoint or a nonexistent id", () => {
    const cps = flaggedAnchor();
    expect(passes(cps, [q({ targetId: cps[1]!.id })])).toBe(false);
    expect(passes(cps, [q({ targetId: uuid(7777) })])).toBe(false);
  });

  it("rejects a LANDMARK question on an anchor and a CHECKPOINT-typed id equal to nothing", () => {
    const cps = flaggedAnchor();
    expect(passes(cps, [q({ targetType: "LANDMARK", targetId: cps[0]!.id })])).toBe(false);
  });

  it("rejects short answers unless the answer is a proposed answer", () => {
    const cps = flaggedAnchor();
    const id = cps[0]!.id;
    expect(passes(cps, [q({ targetId: id, answer: "ab" })])).toBe(false);
    expect(passes(cps, [q({ targetId: id, answer: "  a " })])).toBe(false);
    expect(passes(cps, [q({ targetId: id, answer: "No", proposedAnswers: ["No", "Yes"] })])).toBe(true);
    const { answer: _omit, ...noAnswer } = q({ targetId: id });
    expect(passes(cps, [noAnswer])).toBe(false);
  });

  it("rejects duplicate question ids and targets that also have an unresolved question", () => {
    const cps = flaggedAnchor();
    const id = cps[0]!.id;
    expect(passes(cps, [q({ targetId: id }), q({ targetId: id })])).toBe(false);
    expect(passes(cps, [q({ targetId: id }), q({ id: uuid(901), targetId: id, status: "UNRESOLVED" })])).toBe(false);
  });

  it("Property: random mismatched targets never pass the gate", () => {
    const cps = flaggedAnchor();
    const cue = flaggedCue();
    const real = new Set([cps[0]!.id, ...cue[0]!.landmarkCues.map((l) => l.id)]);
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            n: fc.integer({ min: 1000, max: 999999 }),
            type: fc.constantFrom("CHECKPOINT" as const, "LANDMARK" as const),
            answer: fc.string({ minLength: 3, maxLength: 20 }).filter((s) => s.trim().length >= 3),
          }),
          { minLength: 0, maxLength: 5 },
        ),
        (items) => {
          const qs = items.map((it, k) => q({ id: uuid(2000 + k), targetId: uuid(it.n), targetType: it.type, answer: it.answer }));
          if (qs.some((x) => real.has(x.targetId))) return true;
          expect(passes(cps, qs)).toBe(false);
          expect(passes(cue, qs)).toBe(false);
          return true;
        },
      ),
      { numRuns: 100 },
    );
  });
});
