import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ClarificationQuestionSchema, RouteDraftSchema } from "../schemas/index";
import { detectAmbiguities } from "./ambiguityDetector";
import { generateClarificationQuestions } from "./clarificationGenerator";
import { landmarkIdFor } from "./ids";
import { buildCheckpointCandidates, dropActionLandmarks, parseInstructions } from "./instructionParser";
import { extractLandmarks, toCandidateLandmark } from "./landmarkExtractor";
import { tokenize } from "./tokenizer";

/** Runs the pipeline up to a RouteDraft (assembly proper belongs to task 10). */
function draftFor(text: string) {
  const stream = tokenize(text);
  const landmarks = dropActionLandmarks(stream, extractLandmarks(stream));
  const instructions = parseInstructions(stream, landmarks);
  const ambiguities = detectAmbiguities({ landmarks, instructions });
  const questions = generateClarificationQuestions(ambiguities);
  const draft = {
    checkpoints: buildCheckpointCandidates(instructions, landmarks),
    landmarks: landmarks.map((l) => toCandidateLandmark(l, landmarkIdFor(l.index, l.span.start))),
    clarificationQuestions: questions,
  };
  return { landmarks, ambiguities, draft };
}

const FRAGMENTS = [
  "Go straight reach", "turn left", "turn right", "branch left", "park", "cross", "enter", "pass",
  "at", "behind", "opposite", "just before", "after", "before", "then", "na", "the", "a", "blue",
  "big", "second", "Mr Tunde's", "Total", "gate", "junction", "bus stop", "kiosk", "filling station",
  "church", "building", "maybe", "I think", "Shoprite", "on your left", "on your right", "walk 200 metres",
  "for a while", "follow the road till you feel it", "you will see", "and", ",", ".", "Thanks", "\n",
];

const directionsArb = fc
  .array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 40 })
  .map((parts) => parts.join(" "));

describe("clarificationGenerator", () => {
  it("quotes the author's words and proposes only the author's own wording", () => {
    const { ambiguities, draft } = draftFor("Turn left at Mr Tunde's kiosk. Then go straight reach a big building.");
    expect(ambiguities.map((a) => a.reason)).toEqual(["LOW_CONFIDENCE"]);
    const [q] = draft.clarificationQuestions;
    expect(q?.text).toContain('"big building"');
    expect(q?.proposedAnswers).toEqual(["big building"]);
    expect(q?.status).toBe("UNRESOLVED");
  });

  it("offers no proposed answers for gaps, contradictions or unsupported steps", () => {
    const { draft } = draftFor(
      "Go straight for a while then turn left and right at the blue gate. Follow the road till you feel it.",
    );
    expect(draft.clarificationQuestions.length).toBeGreaterThan(0);
    for (const q of draft.clarificationQuestions) {
      expect(ClarificationQuestionSchema.safeParse(q).success).toBe(true);
      expect(q.proposedAnswers).toBeUndefined();
    }
  });

  it("returns no questions for clear directions", () => {
    expect(
      draftFor("Start at the Total filling station. Go straight reach Mr Tunde's kiosk. Turn left at the blue gate.")
        .draft.clarificationQuestions,
    ).toEqual([]);
  });

  // Property 4: Ambiguity coverage
  // **Validates: Requirements 2.2, 2.3, 2.4, 2.5**
  it("Property 4: every detected ambiguity has a corresponding Clarification Question", () => {
    let totalAmbiguities = 0;
    fc.assert(
      fc.property(directionsArb, (text) => {
        const { landmarks, ambiguities, draft } = draftFor(text);
        totalAmbiguities += ambiguities.length;

        expect(RouteDraftSchema.safeParse(draft).success).toBe(true);

        const checkpointIds = new Set(draft.checkpoints.map((c) => c.id));
        const landmarkIds = new Set(draft.landmarks.map((l) => l.id));
        for (const a of ambiguities) {
          const q = draft.clarificationQuestions.find((x) => x.ambiguityId === a.id);
          expect(q).toBeDefined();
          expect(q?.targetType).toBe(a.targetType);
          expect(q?.targetId).toBe(a.targetId);
          expect(q?.status).toBe("UNRESOLVED");
          // The question points at something that exists in the draft.
          expect((a.targetType === "CHECKPOINT" ? checkpointIds : landmarkIds).has(a.targetId)).toBe(true);
        }
        expect(draft.clarificationQuestions).toHaveLength(ambiguities.length);

        // Requirement 2.2, checked independently of the detector's own bookkeeping.
        const counts = new Map<string, number>();
        for (const l of landmarks) {
          const k = l.description.toLowerCase().replace(/\s+/g, " ");
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const l of landmarks) {
          const k = l.description.toLowerCase().replace(/\s+/g, " ");
          const needsQuestion = l.confidence === "Low" || (counts.get(k) ?? 0) > 1;
          if (!needsQuestion) continue;
          const id = landmarkIdFor(l.index, l.span.start);
          expect(draft.clarificationQuestions.some((q) => q.targetType === "LANDMARK" && q.targetId === id)).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
    // The generator must actually exercise the property.
    expect(totalAmbiguities).toBeGreaterThan(0);
  });
});
