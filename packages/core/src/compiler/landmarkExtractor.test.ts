import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CandidateLandmarkSchema } from "../schemas/index";
import { extractLandmarks, toCandidateLandmark } from "./landmarkExtractor";
import { tokenize } from "./tokenizer";

const extract = (text: string) => extractLandmarks(tokenize(text));

const FRAGMENTS = [
  "go straight reach", "you will see", "turn left", "turn right", "at", "behind", "opposite",
  "just before", "after", "then", "na", "the", "a", "some", "blue", "big", "second", "Mr Tunde's",
  "Total", "gate", "junction", "bus stop", "kiosk", "filling station", "church", "maybe", "I think",
  "Shoprite", "small small", ".", ",", "\n", "Mr.", "1.", "'", "\u2019s",
];

describe("tokenizer", () => {
  it("splits sentences, keeps offsets, and does not split after Mr.", () => {
    const text = "Go straight. Turn left at Mr. Tunde's kiosk!";
    const s = tokenize(text);
    expect(s.sentences.map((x) => x.text)).toEqual(["Go straight.", "Turn left at Mr. Tunde's kiosk!"]);
    for (const t of s.tokens) expect(text.slice(t.start, t.end)).toBe(t.text);
  });

  it("returns an empty stream for empty and punctuation-only input", () => {
    expect(tokenize("").tokens).toEqual([]);
    expect(tokenize("... ---").sentences).toEqual([]);
  });
});

describe("extractLandmarks examples", () => {
  it("rates a named, definite landmark High and keeps source spans", () => {
    const text = "Go straight reach the blue gate, then turn left at Mr Tunde's kiosk.";
    const result = extract(text);
    expect(result.map((l) => [l.description, l.confidence])).toEqual([
      ["blue gate", "High"],
      ["Mr Tunde's kiosk", "High"],
    ]);
    for (const l of result) expect(text.slice(l.span.start, l.span.end)).toBe(l.sourceText);
    expect(result[0]?.relation?.kind).toBe("REACH");
    expect(result[1]?.relation?.kind).toBe("AT");
  });

  it("rates a bare generic landmark Low", () => {
    const [l] = extract("After the junction, you will see a big building.");
    expect(l).toMatchObject({ description: "junction", confidence: "Low" });
    const all = extract("After the junction, you will see a big building.");
    expect(all[1]).toMatchObject({ description: "big building", confidence: "Low" });
    expect(all[1]?.relation?.kind).toBe("SEE");
  });

  it("handles multi-word heads, opposite, and named place after a relation", () => {
    const result = extract("Turn right at the bus stop. The bank is opposite Total filling station, near Shoprite");
    const byDesc = Object.fromEntries(result.map((l) => [l.description, l]));
    expect(byDesc["bus stop"]?.confidence).toBe("Low");
    expect(byDesc["Total filling station"]).toMatchObject({ confidence: "High" });
    expect(byDesc["Total filling station"]?.relation?.kind).toBe("OPPOSITE");
    expect(byDesc["Shoprite"]).toMatchObject({ kind: "PROPER_NAME", confidence: "Medium" });
  });

  it("marks ordinals Medium, notes 'just before', and demotes hedged landmarks", () => {
    const [ord] = extract("Stop just before the second junction.");
    expect(ord).toMatchObject({ description: "second junction", confidence: "Medium" });
    expect(ord?.relation).toMatchObject({ kind: "BEFORE", immediate: true });
    const [hedged] = extract("Maybe turn left at the red pole.");
    expect(hedged).toMatchObject({ description: "red pole", confidence: "Medium" });
    expect(hedged?.confidenceReasons).toContain("HEDGED");
  });

  it("is deterministic and returns nothing for text with no landmarks", () => {
    const text = "Go straight then turn left.";
    expect(extract(text)).toEqual([]);
    const t2 = "Reach the blue gate. Behind the church gate, na the red pole.";
    expect(extract(t2)).toEqual(extract(t2));
    expect(extract(t2).map((l) => l.description)).toEqual(["blue gate", "church gate", "red pole"]);
  });
});

describe("extractLandmarks properties", () => {
  // Property 3: Landmark confidence completeness
  // **Validates: Requirements 2.1**
  it("Property 3: every extracted landmark has confidence High, Medium or Low", () => {
    const text = fc.oneof(
      fc.string({ maxLength: 300 }),
      fc.fullUnicodeString({ maxLength: 100 }),
      fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 30 }).map((p) => p.join(" ")),
    );
    fc.assert(
      fc.property(text, (input) => {
        for (const l of extract(input)) {
          expect(["High", "Medium", "Low"]).toContain(l.confidence);
          // The shared Zod schema accepts it as a CandidateLandmark.
          const candidate = toCandidateLandmark(l, "123e4567-e89b-42d3-a456-426614174000");
          expect(CandidateLandmarkSchema.safeParse(candidate).success).toBe(true);
          expect(input.slice(l.span.start, l.span.end)).toBe(l.sourceText);
        }
      }),
      { numRuns: 200 },
    );
  });
});
