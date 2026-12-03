// Ambiguity detection. Pure and deterministic, no I/O.
//
// Finds everything in the directions the compiler must not settle on its own:
// low-confidence landmarks, duplicate descriptions, gaps, contradictions and
// instructions it cannot support. Each one becomes a Clarification Question
// (see clarificationGenerator.ts). Excerpts are always the author's own words.

import { MAX_INSTRUCTION_LENGTH } from "../schemas/index";
import type { Ambiguity, AmbiguityReason, AmbiguityType } from "../types/index";
import { checkpointIdFor, deterministicUuid, landmarkIdFor } from "./ids";
import type { ExtractedLandmark } from "./landmarkExtractor";
import { hasAction, turnDirections } from "./instructionParser";
import type { Direction, ParsedInstruction } from "./instructionParser";

export interface DetectionInput {
  /** Landmarks as passed to `parseInstructions` (same order). */
  readonly landmarks: readonly ExtractedLandmark[];
  readonly instructions: readonly ParsedInstruction[];
}

const clip = (s: string): string => (s.length > MAX_INSTRUCTION_LENGTH ? s.slice(0, MAX_INSTRUCTION_LENGTH) : s);

const landmarkKey = (l: ExtractedLandmark): string => l.description.toLowerCase().replace(/\s+/g, " ");

const lmId = (l: ExtractedLandmark): string => landmarkIdFor(l.index, l.span.start);
const cpId = (i: ParsedInstruction): string => checkpointIdFor(i.index, i.span.start);

class Collector {
  private readonly byId = new Map<string, Ambiguity>();

  add(
    type: AmbiguityType,
    reason: AmbiguityReason,
    targetType: "CHECKPOINT" | "LANDMARK",
    targetId: string,
    relatedIds: readonly string[],
    excerpts: readonly string[],
  ): void {
    const id = deterministicUuid("ambiguity", [type, reason, targetId, ...relatedIds].join("|"));
    if (this.byId.has(id)) return;
    const unique = [...new Set(excerpts.map(clip).filter((e) => e.length > 0))];
    this.byId.set(id, {
      id,
      type,
      reason,
      targetType,
      targetId,
      relatedIds: [...relatedIds],
      excerpts: unique.length > 0 ? unique : ["(empty)"],
    });
  }

  list(): Ambiguity[] {
    return [...this.byId.values()];
  }
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/** Landmarks whose relation ties them to where a turn happens (not "pass" or "see"). */
const TURN_ANCHOR_EXCLUDED = new Set(["PASS", "SEE"]);

export function detectAmbiguities(input: DetectionInput): Ambiguity[] {
  const { landmarks, instructions } = input;
  const out = new Collector();

  // --- LowConfidence and DuplicateDescription (Requirement 2.2) -------------
  const groups = new Map<string, ExtractedLandmark[]>();
  for (const l of landmarks) {
    if (l.confidence === "Low") {
      out.add("LowConfidence", "LOW_CONFIDENCE", "LANDMARK", lmId(l), [], [l.description]);
    }
    const key = landmarkKey(l);
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const l of group) {
      const others = group.filter((o) => o !== l).map(lmId);
      out.add("DuplicateDescription", "DUPLICATE", "LANDMARK", lmId(l), others, [l.description]);
    }
  }

  // --- UnsupportedInstruction -----------------------------------------------
  for (const inst of instructions) {
    const id = cpId(inst);
    const hasLandmark = inst.landmarkIndexes.length > 0;
    const hasDirection = inst.directions.some((d) => d.role === "TURN");
    const hasMovement = inst.actions.some((a) => a.kind !== "SEE" && a.kind !== "REACH");

    if (inst.vagueMentions.length > 0) {
      out.add("UnsupportedInstruction", "VAGUE_PHRASE", "CHECKPOINT", id, [], [
        inst.text,
        ...inst.vagueMentions.map((v) => v.text),
      ]);
    } else if (inst.actions.length === 0 && !hasLandmark && !hasDirection) {
      out.add("UnsupportedInstruction", "NO_INSTRUCTION", "CHECKPOINT", id, [], [inst.text]);
    } else if (!hasLandmark && !hasMovement && !hasDirection && hasAction(inst, "REACH")) {
      out.add("UnsupportedInstruction", "UNIDENTIFIED_TARGET", "CHECKPOINT", id, [], [inst.text]);
    }
    if (inst.tooLong) {
      out.add("UnsupportedInstruction", "TOO_LONG", "CHECKPOINT", id, [], [inst.text]);
    }
  }

  // --- Gap (Requirement 2.4) -------------------------------------------------
  const flaggedNoInstruction = (inst: ParsedInstruction): boolean =>
    inst.actions.length === 0 && inst.landmarkIndexes.length === 0 && inst.directions.length === 0;
  const firstInst = instructions[0];
  const lastInst = instructions[instructions.length - 1];
  if (firstInst !== undefined && firstInst.landmarkIndexes.length === 0 && !flaggedNoInstruction(firstInst)) {
    out.add("Gap", "MISSING_START", "CHECKPOINT", cpId(firstInst), [], [firstInst.text]);
  }
  if (lastInst !== undefined && lastInst.landmarkIndexes.length === 0 && !flaggedNoInstruction(lastInst)) {
    out.add("Gap", "MISSING_DESTINATION", "CHECKPOINT", cpId(lastInst), [], [lastInst.text]);
  }
  instructions.forEach((inst, i) => {
    const turnsWithoutDirection =
      hasAction(inst, "TURN", "BRANCH") && !inst.directions.some((d) => d.role === "TURN");
    if (turnsWithoutDirection) {
      out.add("Gap", "MISSING_DIRECTION", "CHECKPOINT", cpId(inst), [], [inst.text]);
    }
    const prev = instructions[i - 1];
    const noMovement = inst.actions.length === 0 && !inst.directions.some((d) => d.role === "TURN");
    if (prev !== undefined && noMovement && inst.landmarkIndexes.length > 0) {
      out.add("Gap", "MISSING_TRANSITION", "CHECKPOINT", cpId(inst), [cpId(prev)], [prev.text, inst.text]);
    }
  });

  // --- Contradiction (Requirement 2.3) --------------------------------------
  // (a) one instruction sends the traveler both left and right.
  for (const inst of instructions) {
    const dirs = turnDirections(inst);
    if (dirs.includes("LEFT") && dirs.includes("RIGHT")) {
      out.add("Contradiction", "CONTRADICTORY_ACTIONS", "CHECKPOINT", cpId(inst), [], [inst.text]);
    }
  }

  // (b) the same landmark, tied the same way, with a different direction later.
  const turnsSeen = new Map<string, { inst: ParsedInstruction; dirs: Set<Direction> }[]>();
  for (const inst of instructions) {
    const dirs = new Set(turnDirections(inst));
    if (dirs.size === 0) continue;
    for (const li of inst.landmarkIndexes) {
      const l = landmarks[li];
      const kind = l?.relation?.kind;
      if (l === undefined || kind === undefined || TURN_ANCHOR_EXCLUDED.has(kind)) continue;
      const key = `${landmarkKey(l)}|${kind}`;
      const prior = [...(turnsSeen.get(key) ?? [])].reverse().find((p) => !sameSet(p.dirs, dirs));
      if (prior !== undefined) {
        out.add("Contradiction", "CONFLICTING_TURN", "CHECKPOINT", cpId(inst), [cpId(prior.inst)], [
          prior.inst.text,
          inst.text,
        ]);
      }
      turnsSeen.set(key, [...(turnsSeen.get(key) ?? []), { inst, dirs }]);
    }
  }

  // (c) the same landmark described on the left and on the right.
  const sidesSeen = new Map<string, { side: Direction; landmark: ExtractedLandmark; inst: ParsedInstruction }[]>();
  for (const inst of instructions) {
    for (const d of inst.directions) {
      if (d.role !== "SIDE" || d.landmarkIndex === undefined) continue;
      const l = landmarks[d.landmarkIndex];
      if (l === undefined) continue;
      const key = landmarkKey(l);
      const prior = [...(sidesSeen.get(key) ?? [])].reverse().find((p) => p.side !== d.direction);
      if (prior !== undefined) {
        const related = prior.landmark === l ? [] : [lmId(prior.landmark)];
        out.add("Contradiction", "CONFLICTING_SIDE", "LANDMARK", lmId(l), related, [prior.inst.text, inst.text]);
      }
      sidesSeen.set(key, [...(sidesSeen.get(key) ?? []), { side: d.direction, landmark: l, inst }]);
    }
  }

  // (d) "A before B" in one place and "B before A" in another.
  const edges: { first: string; second: string; landmark: ExtractedLandmark; inst: ParsedInstruction }[] = [];
  for (const inst of instructions) {
    const inClause = inst.landmarkIndexes.flatMap((li) => {
      const l = landmarks[li];
      return l === undefined ? [] : [l];
    });
    for (let k = 1; k < inClause.length; k++) {
      const prev = inClause[k - 1];
      const cur = inClause[k];
      const rel = cur?.relation;
      if (prev === undefined || cur === undefined || rel === undefined) continue;
      if (rel.kind !== "BEFORE" && rel.kind !== "AFTER") continue;
      if (rel.span.start < prev.span.end) continue;
      const a = landmarkKey(prev);
      const b = landmarkKey(cur);
      if (a === b) continue;
      const edge =
        rel.kind === "BEFORE"
          ? { first: a, second: b, landmark: cur, inst }
          : { first: b, second: a, landmark: cur, inst };
      const clash = [...edges].reverse().find((e) => e.first === edge.second && e.second === edge.first);
      if (clash !== undefined) {
        out.add("Contradiction", "CONFLICTING_ORDER", "LANDMARK", lmId(cur), [lmId(clash.landmark)], [
          clash.inst.text,
          inst.text,
        ]);
      }
      edges.push(edge);
    }
  }

  return out.list();
}
