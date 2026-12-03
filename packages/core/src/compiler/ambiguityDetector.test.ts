import { describe, expect, it } from "vitest";
import { AmbiguitySchema } from "../schemas/index";
import { detectAmbiguities } from "./ambiguityDetector";
import { dropActionLandmarks, parseInstructions } from "./instructionParser";
import { extractLandmarks } from "./landmarkExtractor";
import { tokenize } from "./tokenizer";

function detect(text: string) {
  const stream = tokenize(text);
  const landmarks = dropActionLandmarks(stream, extractLandmarks(stream));
  const instructions = parseInstructions(stream, landmarks);
  return detectAmbiguities({ landmarks, instructions });
}

const reasons = (text: string) => detect(text).map((a) => a.reason);

describe("detectAmbiguities", () => {
  it("returns nothing for clear directions", () => {
    expect(
      detect("Start at the Total filling station. Go straight reach Mr Tunde's kiosk. Turn left at the blue gate."),
    ).toEqual([]);
  });

  it("LowConfidence: flags a bare generic landmark", () => {
    const found = detect("Turn left at Mr Tunde's kiosk. Then go straight reach a big building.");
    const low = found.filter((a) => a.type === "LowConfidence");
    expect(low.map((a) => a.excerpts)).toEqual([["big building"]]);
    expect(low[0]?.targetType).toBe("LANDMARK");
  });

  it("DuplicateDescription: flags every landmark sharing a description", () => {
    const dup = detect("Turn left at the blue gate. Go straight reach the blue gate.").filter(
      (a) => a.type === "DuplicateDescription",
    );
    expect(dup).toHaveLength(2);
    expect(dup[0]?.relatedIds).toEqual([dup[1]?.targetId]);
  });

  it("Gap: missing start, destination, direction and transition", () => {
    expect(reasons("Go straight for a while then turn left at the blue gate.")).toContain("MISSING_START");
    expect(reasons("Start at the bus stop then walk 200 metres.")).toContain("MISSING_DESTINATION");
    expect(reasons("Turn at the blue gate then go straight reach the church.")).toContain("MISSING_DIRECTION");
    const transition = detect("Start at the bus stop. Mr Tunde's kiosk. Turn left at the blue gate.").filter(
      (a) => a.reason === "MISSING_TRANSITION",
    );
    expect(transition).toHaveLength(1);
    expect(transition[0]?.excerpts).toEqual(["Start at the bus stop", "Mr Tunde's kiosk"]);
  });

  it("Contradiction: left and right in one step", () => {
    expect(reasons("Turn left and right at the blue gate.")).toContain("CONTRADICTORY_ACTIONS");
  });

  it("Contradiction: different directions at the same landmark", () => {
    const found = detect("Turn left at the blue gate. Then turn right at the blue gate.");
    const c = found.find((a) => a.reason === "CONFLICTING_TURN");
    expect(c?.targetType).toBe("CHECKPOINT");
    expect(c?.relatedIds).toHaveLength(1);
    expect(c?.excerpts).toEqual(["Turn left at the blue gate", "turn right at the blue gate"]);
  });

  it("does not flag a turn before a landmark and another after it", () => {
    expect(reasons("Turn left just before the blue gate. Then turn right just after the blue gate.")).not.toContain(
      "CONFLICTING_TURN",
    );
  });

  it("Contradiction: same landmark on the left and on the right", () => {
    expect(
      reasons("Mr Tunde's kiosk is on your left. Mr Tunde's kiosk is on your right."),
    ).toContain("CONFLICTING_SIDE");
  });

  it("Contradiction: 'before' and 'after' disagree on order", () => {
    expect(
      reasons("Turn left at the kiosk before the church. Then turn right at the church before the kiosk."),
    ).toContain("CONFLICTING_ORDER");
  });

  it("UnsupportedInstruction: vague phrases and steps with nothing to act on", () => {
    expect(detect("Follow the road till you feel it.").map((a) => [a.type, a.reason])).toContainEqual([
      "UnsupportedInstruction",
      "VAGUE_PHRASE",
    ]);
    expect(reasons("Turn left at the blue gate. Enjoy the nice weather.")).toContain("NO_INSTRUCTION");
  });

  it("produces schema-valid ambiguities with stable ids", () => {
    const text = "Go straight for a while then turn at the big building. Follow the road till you feel it.";
    const first = detect(text);
    expect(first.length).toBeGreaterThan(0);
    for (const a of first) expect(AmbiguitySchema.safeParse(a).success).toBe(true);
    expect(detect(text)).toEqual(first);
  });
});
