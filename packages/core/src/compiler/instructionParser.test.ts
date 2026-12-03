import { describe, expect, it } from "vitest";
import { CheckpointCandidateSchema } from "../schemas/index";
import { extractLandmarks } from "./landmarkExtractor";
import {
  buildCheckpointCandidates,
  dropActionLandmarks,
  parseInstructions,
  turnDirections,
} from "./instructionParser";
import { tokenize } from "./tokenizer";

function run(text: string) {
  const stream = tokenize(text);
  const landmarks = dropActionLandmarks(stream, extractLandmarks(stream));
  const instructions = parseInstructions(stream, landmarks);
  return { text, stream, landmarks, instructions };
}

describe("parseInstructions", () => {
  it("splits at 'then' and records actions, directions and landmarks with source spans", () => {
    const { text, landmarks, instructions } = run(
      "Go straight reach the blue gate, then turn left at Mr Tunde's kiosk.",
    );
    expect(instructions.map((i) => i.text)).toEqual([
      "Go straight reach the blue gate",
      "turn left at Mr Tunde's kiosk",
    ]);
    const [first, second] = instructions;
    expect(first?.actions.map((a) => a.kind)).toEqual(["GO", "REACH"]);
    expect(turnDirections(first!)).toEqual(["STRAIGHT"]);
    expect(first?.landmarkIndexes.map((i) => landmarks[i]?.description)).toEqual(["blue gate"]);
    expect(second?.actions.map((a) => a.kind)).toEqual(["TURN"]);
    expect(turnDirections(second!)).toEqual(["LEFT"]);
    for (const i of instructions) expect(text.slice(i.span.start, i.span.end)).toBe(i.text);
  });

  it("reads Nigerian English verbs: branch, park, and 'go straight reach'", () => {
    const { instructions, landmarks } = run("Branch left. Park for the junction.");
    expect(instructions.map((i) => i.actions.map((a) => a.kind))).toEqual([["BRANCH"], ["PARK"]]);
    expect(turnDirections(instructions[0]!)).toEqual(["LEFT"]);
    expect(landmarks.map((l) => l.description)).toEqual(["junction"]);
  });

  it("keeps 'the park' and 'motor park' as landmarks, not the verb", () => {
    const { landmarks } = run("Turn right at the motor park. Cross to the park.");
    expect(landmarks.map((l) => l.description)).toEqual(["motor park", "park"]);
  });

  it("recognises cross, pass, enter and take", () => {
    const { instructions } = run("Cross the road. Pass the church. Enter the compound. Take the second junction.");
    expect(instructions.map((i) => i.actions[0]?.kind)).toEqual(["CROSS", "PASS", "ENTER", "TAKE"]);
  });

  it("separates a turn from a side description", () => {
    const { instructions } = run("Turn left at the kiosk on your right.");
    const dirs = instructions[0]!.directions;
    expect(dirs.map((d) => [d.direction, d.role])).toEqual([
      ["LEFT", "TURN"],
      ["RIGHT", "SIDE"],
    ]);
    expect(dirs[1]?.landmarkIndex).toBe(0);
  });

  it("does not read 'right after' as a direction", () => {
    const { instructions } = run("Stop right after the bridge.");
    expect(instructions[0]?.directions).toEqual([]);
  });

  it("captures distance hints verbatim and never invents one", () => {
    const { text, instructions } = run("Walk 200 metres, then turn right at the church for a short distance.");
    const hints = instructions.flatMap((i) => i.distanceHints);
    expect(hints.map((h) => h.text)).toEqual(["200 metres", "a short distance"]);
    for (const h of hints) expect(text.slice(h.span.start, h.span.end)).toBe(h.text);
    expect(run("Turn left at the blue gate.").instructions[0]?.distanceHints).toEqual([]);
  });

  it("flags vague phrases and ignores pleasantries", () => {
    const { instructions } = run("Follow the road till you feel it. Thanks!");
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.vagueMentions.map((v) => v.text)).toEqual(["you feel it"]);
  });

  it("returns nothing for empty input", () => {
    expect(run("").instructions).toEqual([]);
  });
});

describe("buildCheckpointCandidates", () => {
  it("builds schema-valid candidates from the author's own words", () => {
    const { landmarks, instructions } = run("Go straight reach the blue gate, then turn left at Mr Tunde's kiosk.");
    const candidates = buildCheckpointCandidates(instructions, landmarks);
    expect(candidates).toHaveLength(2);
    for (const c of candidates) expect(CheckpointCandidateSchema.safeParse(c).success).toBe(true);
    expect(candidates[0]?.instruction).toBe("Go straight reach the blue gate");
    expect(candidates[0]?.landmarkCues.map((c) => c.description)).toEqual(["blue gate"]);
  });

  it("is deterministic", () => {
    const a = run("Turn left at the blue gate.");
    const b = run("Turn left at the blue gate.");
    expect(buildCheckpointCandidates(a.instructions, a.landmarks)).toEqual(
      buildCheckpointCandidates(b.instructions, b.landmarks),
    );
  });
});
