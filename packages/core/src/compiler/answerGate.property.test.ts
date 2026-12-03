import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MIN_FREE_TEXT_ANSWER_LENGTH } from "../schemas/index";
import { compile, hasBlockingQuestions, MAX_ANSWER_LENGTH, resolveQuestion } from "./index";

const FRAGMENTS = [
  "Go straight", "turn left", "turn right", "park", "at", "behind", "opposite", "just before",
  "then", "na", "the", "a", "blue", "big", "Mr Tunde's", "gate", "junction", "bus stop", "kiosk",
  "church", "maybe", "Shoprite", "on your left", "you go feel it", ",", ".", "Thanks", "...",
];

const directions = fc.oneof(
  fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 25 }).map((p) => p.join(" ")),
  fc.string({ minLength: 0, maxLength: 120 }),
);

const padding = fc.array(fc.constantFrom(" ", "\t", "\n"), { maxLength: 4 }).map((p) => p.join(""));
const visible = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGH0123456789'.,-");

/** Free text whose trimmed length is below the minimum (0 to 2 visible chars). */
const shortAnswer = fc
  .tuple(padding, fc.array(visible, { maxLength: MIN_FREE_TEXT_ANSWER_LENGTH - 1 }), padding)
  .map(([a, core, b]) => a + core.join("") + b);

/** Free text whose trimmed length is 3 up to the maximum. */
const validAnswer = fc
  .tuple(padding, fc.array(visible, { minLength: MIN_FREE_TEXT_ANSWER_LENGTH, maxLength: 200 }), padding)
  .map(([a, core, b]) => a + core.join("") + b);

describe("answer gate", () => {
  // Property 6: Free-text answer length gate
  // **Validates: Requirements 3.3**
  it("keeps a question UNRESOLVED for free text under 3 characters and resolves it at 3 or more", () => {
    fc.assert(
      fc.property(
        directions,
        fc.nat(),
        shortAnswer,
        validAnswer,
        (text, pick, short, valid) => {
          const { draft } = compile({ text });
          fc.pre(draft.clarificationQuestions.length >= 1);
          const q = draft.clarificationQuestions[pick % draft.clarificationQuestions.length]!;
          // A proposed answer chosen as written is a different path; keep free text out of it.
          fc.pre(!(q.proposedAnswers ?? []).some((p) => p.trim() === short.trim()));

          // Too short: rejected, draft untouched, still blocking.
          const tooShort = resolveQuestion(draft, q.id, short);
          expect(tooShort.ok).toBe(false);
          expect(draft.clarificationQuestions.find((x) => x.id === q.id)?.status).toBe("UNRESOLVED");
          expect(hasBlockingQuestions(draft)).toBe(true);

          // Long enough: that question becomes RESOLVED with the trimmed answer.
          expect(valid.trim().length).toBeGreaterThanOrEqual(MIN_FREE_TEXT_ANSWER_LENGTH);
          expect(valid.trim().length).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
          const ok = resolveQuestion(draft, q.id, valid);
          expect(ok.ok).toBe(true);
          if (ok.ok) {
            const after = ok.draft.clarificationQuestions.find((x) => x.id === q.id);
            expect(after?.status).toBe("RESOLVED");
            expect(after?.answer).toBe(valid.trim());
            // Other questions keep their status.
            for (const other of ok.draft.clarificationQuestions) {
              if (other.id !== q.id) expect(other.status).toBe("UNRESOLVED");
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("rejects an empty answer and accepts exactly 3 characters (boundary)", () => {
    const { draft } = compile({ text: "   " });
    const q = draft.clarificationQuestions[0]!;
    expect(resolveQuestion(draft, q.id, "  ab  ").ok).toBe(false);
    expect(resolveQuestion(draft, q.id, "").ok).toBe(false);
    expect(resolveQuestion(draft, q.id, " abc ").ok).toBe(true);
  });
});
