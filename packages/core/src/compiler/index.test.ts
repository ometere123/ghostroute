import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RouteDraftSchema } from "../schemas/index";
import { compile, hasBlockingQuestions, isPublishReady, resolveQuestion } from "./index";

const FRAGMENTS = [
  "Go straight", "turn left", "turn right", "park", "at", "behind", "opposite", "just before",
  "then", "na", "the", "a", "blue", "big", "Mr Tunde's", "gate", "junction", "bus stop", "kiosk",
  "church", "maybe", "Shoprite", "on your left", "walk 200 metres", "you go feel it", ",", ".", "Thanks",
  "\n", "  ", "!!!", "...",
];

describe("compile", () => {
  // Property 2: Compilation engine liveness
  // **Validates: Requirements 1.4**
  it("returns at least one landmark or one clarification question for any text of 10+ characters", () => {
    const blankish = fc
      .array(fc.constantFrom(" ", "\n", "\t", ".", ",", "!", "?", "-", "'", "\u00a0", "…"), { minLength: 10, maxLength: 60 })
      .map((p) => p.join(""));
    const fragments = fc
      .array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 30 })
      .map((p) => p.join(" "))
      .filter((s) => s.length >= 10);
    const text = fc.oneof(
      fc.string({ minLength: 10, maxLength: 300 }),
      fc.fullUnicodeString({ minLength: 10, maxLength: 200 }),
      blankish,
      fragments,
    );
    fc.assert(
      fc.property(text, (t) => {
        const { draft } = compile({ text: t });
        expect(RouteDraftSchema.safeParse(draft).success).toBe(true);
        expect(draft.landmarks.length + draft.clarificationQuestions.length).toBeGreaterThanOrEqual(1);
      }),
      { numRuns: 300 },
    );
  });

  it("asks a question for blank and punctuation-only text instead of returning nothing", () => {
    for (const text of ["          ", "...!!!???...", "Thanks, thanks!"]) {
      const { draft } = compile({ text });
      expect(draft.clarificationQuestions.length).toBeGreaterThanOrEqual(1);
      expect(hasBlockingQuestions(draft)).toBe(true);
      expect(isPublishReady(draft)).toBe(false);
    }
  });

  it("is deterministic", () => {
    const text = "From the Sango garage, turn left at the blue gate. Pass Mama Ngozi's shop and stop at the mosque.";
    expect(compile({ text })).toEqual(compile({ text }));
  });

  it("orders checkpoints as written, each with a source span that is the author's own words (Nigerian English)", () => {
    const text =
      "Start from Alhaji Bello's pharmacy for the main road. Turn left at the blue gate, then go straight reach the Dangote billboard. " +
      "Enter the compound behind the white church.";
    const { draft, sourceMap } = compile({ text });
    expect(sourceMap).toBeDefined();
    const spans = sourceMap!.checkpoints;
    expect(spans.length).toBe(draft.checkpoints.length);
    expect(spans.length).toBeGreaterThanOrEqual(3);
    spans.forEach((s, i) => {
      expect(s.id).toBe(draft.checkpoints[i]!.id);
      expect(text.slice(s.span.start, s.span.end)).toBe(draft.checkpoints[i]!.instruction);
      if (i > 0) expect(s.span.start).toBeGreaterThanOrEqual(spans[i - 1]!.span.end);
    });
    const instructions = draft.checkpoints.map((c) => c.instruction.toLowerCase());
    const at = (needle: string) => instructions.findIndex((x) => x.includes(needle));
    expect(at("pharmacy")).toBeLessThan(at("blue gate"));
    expect(at("blue gate")).toBeLessThan(at("billboard"));
    expect(at("billboard")).toBeLessThan(at("church"));
    for (const l of sourceMap!.landmarks) expect(text.slice(l.span.start, l.span.end).length).toBeGreaterThan(0);
  });

  it("orders checkpoints as written, with source spans (plain English)", () => {
    const text =
      "Begin at the Greenfield school gate. Walk past the red water tank and cross the bridge. Take the second left. Stop at the yellow house.";
    const { draft, sourceMap } = compile({ text });
    const spans = sourceMap!.checkpoints;
    expect(spans.length).toBe(draft.checkpoints.length);
    expect(spans.length).toBeGreaterThanOrEqual(3);
    spans.forEach((s, i) => {
      expect(text.slice(s.span.start, s.span.end)).toBe(draft.checkpoints[i]!.instruction);
      if (i > 0) expect(s.span.start).toBeGreaterThan(spans[i - 1]!.span.start);
    });
    expect(draft.checkpoints[0]!.instruction).toContain("school gate");
    expect(draft.checkpoints[draft.checkpoints.length - 1]!.instruction).toContain("yellow house");
  });

  it("never yields a publish-ready draft while ambiguity is unresolved", () => {
    const texts = [
      "Go to the big building then turn somewhere and you will feel it. Park at a shop.",
      "Turn left at the blue gate. Turn right at the blue gate. Reach the kiosk.",
      "Walk till you see the kiosk. Then ask people. Reach the mosque.",
    ];
    for (const text of texts) {
      const { draft } = compile({ text });
      expect(draft.clarificationQuestions.length).toBeGreaterThan(0);
      expect(hasBlockingQuestions(draft)).toBe(true);
      expect(isPublishReady(draft)).toBe(false);
    }
  });

  it("keeps blocking until every question has a valid answer", () => {
    const { draft } = compile({ text: "Go to the big building then turn somewhere. Park at a shop." });
    let current = draft;
    const [first, ...rest] = current.clarificationQuestions;
    expect(first).toBeDefined();

    // A 2-character answer is rejected and nothing changes.
    const short = resolveQuestion(current, first!.id, "ab  ");
    expect(short.ok).toBe(false);
    expect(hasBlockingQuestions(current)).toBe(true);

    // Unknown question.
    expect(resolveQuestion(current, "00000000-0000-4000-8000-000000000000", "something").ok).toBe(false);

    // Exactly 3 characters is accepted.
    const ok = resolveQuestion(current, first!.id, " abc ");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    current = ok.draft;
    const resolved = current.clarificationQuestions.find((q) => q.id === first!.id)!;
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.answer).toBe("abc");
    expect(hasBlockingQuestions(current)).toBe(rest.length > 0);

    for (const q of rest) {
      const r = resolveQuestion(current, q.id, "a landmark the author wrote");
      expect(r.ok).toBe(true);
      if (r.ok) current = r.draft;
    }
    expect(hasBlockingQuestions(current)).toBe(false);
  });

  it("applies an answer about a landmark to the landmark and its cue, and marks it High", () => {
    const { draft } = compile({ text: "Turn left at the old building. Then go straight reach Mr Tunde's kiosk." });
    const q = draft.clarificationQuestions.find((x) => x.targetType === "LANDMARK");
    expect(q).toBeDefined();
    const r = resolveQuestion(draft, q!.id, "Yellow clinic with the green door");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lm = r.draft.landmarks.find((l) => l.id === q!.targetId)!;
    expect(lm.description).toBe("Yellow clinic with the green door");
    expect(lm.confidence).toBe("High");
    const cue = r.draft.checkpoints.flatMap((c) => c.landmarkCues).find((c) => c.id === q!.targetId);
    expect(cue?.description).toBe("Yellow clinic with the green door");
    expect(RouteDraftSchema.safeParse(r.draft).success).toBe(true);
  });

  it("can reach a publish-ready draft only after every question is answered and the graph is valid", () => {
    // A clean route: two named landmarks, a direction at each step.
    const { draft } = compile({
      text: "Start at Mama Ngozi's shop. Turn left at Dangote billboard. Go straight reach Alhaji Bello's pharmacy.",
    });
    if (draft.clarificationQuestions.length === 0) {
      expect(isPublishReady(draft)).toBe(draft.checkpoints.length >= 2 && draft.checkpoints.every((c) => c.landmarkCues.length > 0));
      return;
    }
    let current = draft;
    for (const q of draft.clarificationQuestions) {
      expect(isPublishReady(current)).toBe(false);
      const r = resolveQuestion(current, q.id, "the author's own words");
      expect(r.ok).toBe(true);
      if (r.ok) current = r.draft;
    }
    expect(hasBlockingQuestions(current)).toBe(false);
  });

  it("treats a RESOLVED question with no valid answer as unresolved", () => {
    const { draft } = compile({ text: "Go to the big building then turn somewhere. Park at a shop." });
    const forged = {
      ...draft,
      clarificationQuestions: draft.clarificationQuestions.map((q) => ({ ...q, status: "RESOLVED" as const, answer: "x" })),
    };
    expect(hasBlockingQuestions(forged)).toBe(true);
    expect(isPublishReady(forged)).toBe(false);
  });
});
