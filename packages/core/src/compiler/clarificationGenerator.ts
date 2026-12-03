// Clarification question generation. Pure and deterministic, no I/O.
//
// One question per ambiguity, in the same order. Question text quotes only the
// author's own words (the ambiguity excerpts). A proposed answer is offered only
// when it is the author's own wording: for a low-confidence landmark, "keep it as
// written". Everything else is left to the author's free text, because the
// compiler must never invent a direction, distance or landmark.

import type { Ambiguity, ClarificationQuestion } from "../types/index";
import { deterministicUuid } from "./ids";

const MAX_QUOTE = 120;
const MAX_PROPOSED_LENGTH = 500;

function quote(s: string): string {
  const flat = s.replace(/\s+/g, " ").trim();
  const clipped = flat.length > MAX_QUOTE ? `${flat.slice(0, MAX_QUOTE)}…` : flat;
  return `"${clipped}"`;
}

function textFor(a: Ambiguity): string {
  const first = quote(a.excerpts[0] ?? "");
  const second = quote(a.excerpts[1] ?? a.excerpts[0] ?? "");
  switch (a.reason) {
    case "LOW_CONFIDENCE":
      return `Is ${first} specific enough for a traveler to recognise? Please describe it in your own words, such as its name, its colour, or what stands next to it.`;
    case "DUPLICATE":
      return `${first} appears more than once in your directions. Is it the same place each time, or different places? Please say how a traveler can tell them apart.`;
    case "MISSING_START":
      return `Where does this route start? The first step, ${first}, does not mention a landmark. Please name a place a traveler can recognise at the start.`;
    case "MISSING_DESTINATION":
      return `How will a traveler know they have arrived? The last step, ${first}, does not mention a landmark. Please name the place where the route ends.`;
    case "MISSING_DIRECTION":
      return `This step does not say which way to go: ${first}. Please tell us the direction the traveler should take.`;
    case "MISSING_TRANSITION":
      return `How does a traveler get from ${first} to ${second}? There is no direction between them. Please add the missing step.`;
    case "CONTRADICTORY_ACTIONS":
      return `This step gives conflicting directions: ${first}. Which way should the traveler go?`;
    case "CONFLICTING_TURN":
      return `These two steps give different directions at the same landmark: ${first} and ${second}. Which one is correct?`;
    case "CONFLICTING_SIDE":
      return `Your directions put the same landmark on different sides: ${first} and ${second}. Which side is it on?`;
    case "CONFLICTING_ORDER":
      return `Your directions disagree about the order of two landmarks: ${first} and ${second}. Which comes first?`;
    case "VAGUE_PHRASE":
      return `This step is hard for a traveler to follow: ${first}. Please replace it with a landmark or direction you are sure about.`;
    case "NO_INSTRUCTION":
      return `We could not find a direction or landmark in ${first}. Please say what the traveler should do or look for here.`;
    case "UNIDENTIFIED_TARGET":
      return `${first} does not say what the traveler should reach. Please name the landmark.`;
    case "TOO_LONG":
      return `This step is too long to keep as one checkpoint: ${first}. Please split it into shorter steps.`;
  }
}

function proposedFor(a: Ambiguity): string[] | undefined {
  if (a.reason !== "LOW_CONFIDENCE") return undefined;
  const own = a.excerpts.filter((e) => e.length > 0 && e.length <= MAX_PROPOSED_LENGTH);
  return own.length > 0 ? own : undefined;
}

/** Returns one UNRESOLVED question per ambiguity, in input order. */
export function generateClarificationQuestions(ambiguities: readonly Ambiguity[]): ClarificationQuestion[] {
  return ambiguities.map((a) => {
    const proposedAnswers = proposedFor(a);
    const base = {
      id: deterministicUuid("question", a.id),
      text: textFor(a),
      targetType: a.targetType,
      targetId: a.targetId,
      ambiguityId: a.id,
      status: "UNRESOLVED" as const,
    };
    return proposedAnswers !== undefined ? { ...base, proposedAnswers } : base;
  });
}
