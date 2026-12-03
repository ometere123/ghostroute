// Directional instruction parser. Pure and deterministic, no I/O.
//
// Splits the author's directions into clauses (one clause = one checkpoint
// candidate) and records the actions, directions, distance hints and vague
// phrases the author wrote in each. Nothing is invented: every piece of text
// returned is an exact slice of the source, with its span. Distance hints are
// kept as the author's words and are never converted into numbers.

import { MAX_CUES_PER_CHECKPOINT, MAX_INSTRUCTION_LENGTH } from "../schemas/index";
import type { CheckpointCandidate } from "../types/index";
import { checkpointIdFor, landmarkIdFor } from "./ids";
import type { ExtractedLandmark, SourceSpan } from "./landmarkExtractor";
import type { Token, TokenStream } from "./tokenizer";

export type ActionKind =
  | "TURN"
  | "BRANCH"
  | "GO"
  | "CROSS"
  | "PASS"
  | "ENTER"
  | "TAKE"
  | "PARK"
  | "REACH"
  | "SEE";

export type Direction = "LEFT" | "RIGHT" | "STRAIGHT";

export interface ParsedAction {
  readonly kind: ActionKind;
  readonly text: string;
  readonly span: SourceSpan;
  /** Index into `TokenStream.tokens`. */
  readonly tokenIndex: number;
}

export interface DirectionMention {
  readonly direction: Direction;
  /** TURN: the traveler goes this way. SIDE: a landmark sits on this side ("on your left"). */
  readonly role: "TURN" | "SIDE";
  readonly text: string;
  readonly span: SourceSpan;
  readonly tokenIndex: number;
  /** For SIDE mentions: index (in the landmark list) of the nearest landmark in the clause. */
  readonly landmarkIndex?: number;
}

/** A distance or time the author wrote, kept verbatim. Never interpreted. */
export interface DistanceHint {
  readonly text: string;
  readonly span: SourceSpan;
  readonly kind: "NUMERIC" | "QUALITATIVE";
}

/** A phrase the compiler cannot turn into a checkpoint ("till you feel it"). */
export interface VagueMention {
  readonly text: string;
  readonly span: SourceSpan;
}

export interface ParsedInstruction {
  /** Order in the text (0-based). Also the checkpoint order. */
  readonly index: number;
  /** Exact slice of the source text at `span`. */
  readonly text: string;
  readonly span: SourceSpan;
  readonly sentenceIndex: number;
  /** Token range in `TokenStream.tokens`: [tokenStart, tokenEnd). */
  readonly tokenStart: number;
  readonly tokenEnd: number;
  readonly actions: readonly ParsedAction[];
  readonly directions: readonly DirectionMention[];
  /** Indexes into the landmark list passed to `parseInstructions`. */
  readonly landmarkIndexes: readonly number[];
  readonly distanceHints: readonly DistanceHint[];
  readonly vagueMentions: readonly VagueMention[];
  /** True when the clause cannot fit one checkpoint (instruction or cue limit). */
  readonly tooLong: boolean;
}

// ---------------------------------------------------------------------------
// Vocabulary (English and Nigerian English)
// ---------------------------------------------------------------------------

const ACTION_WORDS: ReadonlyMap<string, ActionKind> = new Map<string, ActionKind>([
  ["turn", "TURN"], ["turning", "TURN"], ["bend", "TURN"],
  ["branch", "BRANCH"], ["branching", "BRANCH"],
  ["go", "GO"], ["going", "GO"], ["walk", "GO"], ["walking", "GO"], ["continue", "GO"],
  ["keep", "GO"], ["proceed", "GO"], ["head", "GO"], ["hold", "GO"], ["move", "GO"],
  ["drive", "GO"], ["come", "GO"],
  ["cross", "CROSS"], ["crossing", "CROSS"],
  ["pass", "PASS"], ["passing", "PASS"], ["past", "PASS"],
  ["enter", "ENTER"], ["entering", "ENTER"],
  ["take", "TAKE"], ["taking", "TAKE"], ["join", "TAKE"],
  ["reach", "REACH"], ["reaching", "REACH"], ["till", "REACH"], ["until", "REACH"],
  ["arrive", "REACH"],
  ["see", "SEE"], ["meet", "SEE"],
]);

/** Words that start a new instruction after a comma ("..., turn left"). */
const CLAUSE_START_WORDS: ReadonlySet<string> = new Set([
  "turn", "take", "go", "walk", "cross", "enter", "pass", "branch", "continue", "keep",
  "proceed", "hold", "join", "reach", "head", "drive",
]);

const TRAILING_CONNECTORS: ReadonlySet<string> = new Set(["and", "but", "so", "then"]);

/** Tokens that, before a bare "park", show it is the verb ("you will park"). */
const PARK_VERB_LEAD: ReadonlySet<string> = new Set([
  "you", "and", "then", "will", "can", "must", "should", "please", "just", "i", "we",
]);

/** "right" followed by one of these is an intensifier ("right after"), not a direction. */
const RIGHT_INTENSIFIED_BY: ReadonlySet<string> = new Set([
  "after", "before", "now", "there", "here", "away", "opposite", "beside", "behind", "next",
  "under", "in", "inside", "outside", "close",
]);

const MOVEMENT_FOR_SIDE: ReadonlySet<ActionKind> = new Set<ActionKind>([
  "TURN", "BRANCH", "GO", "TAKE",
]);

const NUMBER_WORD =
  "(?:\\d+(?:[.,]\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|few|couple(?:\\s+of)?|several)";
const DISTANCE_UNIT =
  "(?:km|kilomet(?:er|re)s?|met(?:er|re)s?|m|minutes?|mins?|seconds?|hours?|hrs?|steps?|paces?|blocks?|houses?|poles?|streets?|corners?)";
const NUMERIC_HINT_SOURCE = `\\b${NUMBER_WORD}\\s*${DISTANCE_UNIT}\\b`;
const QUALITATIVE_HINT_SOURCE =
  "\\b(?:a\\s+short\\s+(?:distance|walk|way)|a\\s+long\\s+(?:way|walk|distance)|a\\s+little\\s+(?:way|while|distance)|for\\s+a\\s+while|small[\\s-]small|not\\s+far|very\\s+far|close\\s+by)\\b";

const VAGUE_SOURCES: readonly string[] = [
  "\\b(?:feel|sense)\\s+(?:it|am)\\b",
  "\\byou(?:'ll|\\s+will|\\s+go)?\\s+(?:just\\s+)?(?:know|feel|sense)\\b",
  "\\bcan'?t\\s+miss\\b",
  "\\bno\\s+go\\s+miss\\b",
  "\\bask\\s+(?:around|anybody|anyone|somebody|someone|people)\\b",
  "\\bsomewhere\\b",
  "\\baround\\s+(?:there|here)\\b",
  "\\bsomehow\\b",
];

const PLEASANTRY = /^(?:thanks?|thank\s+you|good\s+luck|safe\s+(?:journey|trip)|welcome|please|ok(?:ay)?|hello|hi|hey|bye|goodbye|cheers)\b/i;

// ---------------------------------------------------------------------------
// Landmark clean-up
// ---------------------------------------------------------------------------

/**
 * The extractor reads the bare word "park" as a landmark. In Nigerian English
 * "park" is also a verb ("park for the junction"). Drops those verbal uses so
 * they are parsed as an action and never become a landmark. Re-indexes the rest.
 */
export function dropActionLandmarks(
  stream: TokenStream,
  landmarks: readonly ExtractedLandmark[],
): ExtractedLandmark[] {
  const kept = landmarks.filter((l) => {
    if (l.kind !== "HEAD_NOUN" || l.head !== "park" || l.modifiers.length > 0) return true;
    if (l.tokenEnd - l.tokenStart !== 1) return true;
    const prev = stream.tokens[l.tokenStart - 1];
    const sameSentence = prev !== undefined && prev.sentenceIndex === l.sentenceIndex;
    return sameSentence && !PARK_VERB_LEAD.has(prev.lower);
  });
  return kept.map((l, index) => ({ ...l, index }));
}

// ---------------------------------------------------------------------------
// Clause splitting
// ---------------------------------------------------------------------------

interface Clause {
  readonly sentenceIndex: number;
  readonly tokenStart: number;
  readonly tokenEnd: number;
}

function splitClauses(stream: TokenStream): Clause[] {
  const { tokens, text } = stream;
  const clauses: Clause[] = [];

  for (const sentence of stream.sentences) {
    let start = sentence.tokenStart;

    const close = (end: number, next: number): void => {
      let s = start;
      let e = end;
      while (s < e && TRAILING_CONNECTORS.has(tokens[s]?.lower ?? "")) s++;
      while (e > s && TRAILING_CONNECTORS.has(tokens[e - 1]?.lower ?? "")) e--;
      if (e > s) clauses.push({ sentenceIndex: sentence.index, tokenStart: s, tokenEnd: e });
      start = next;
    };

    for (let i = sentence.tokenStart; i < sentence.tokenEnd; i++) {
      const t = tokens[i];
      if (t === undefined) continue;
      if (t.lower === "then") {
        close(i, i + 1);
      } else if (
        t.lower === "after" &&
        i + 1 < sentence.tokenEnd &&
        tokens[i + 1]?.lower === "that"
      ) {
        close(i, i + 2);
        i++;
      } else if (i > start && CLAUSE_START_WORDS.has(t.lower)) {
        const prev = tokens[i - 1];
        if (prev !== undefined && /[,;]/.test(text.slice(prev.end, t.start))) close(i, i);
      }
    }
    close(sentence.tokenEnd, sentence.tokenEnd);
  }
  return clauses;
}

// ---------------------------------------------------------------------------
// Per-clause parsing
// ---------------------------------------------------------------------------

function matchAll(source: string, flags: string, hay: string, offset: number) {
  const re = new RegExp(source, flags);
  const out: { text: string; span: SourceSpan }[] = [];
  for (let m = re.exec(hay); m !== null; m = re.exec(hay)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    out.push({
      text: m[0],
      span: { start: offset + m.index, end: offset + m.index + m[0].length },
    });
  }
  return out;
}

function isSideMention(
  tokens: readonly Token[],
  i: number,
  clauseStart: number,
  hasMovementBefore: boolean,
): boolean {
  const prev = i - 1 >= clauseStart ? tokens[i - 1] : undefined;
  const prev2 = i - 2 >= clauseStart ? tokens[i - 2] : undefined;
  const next = tokens[i + 1];
  if (next !== undefined && next.sentenceIndex === tokens[i]?.sentenceIndex) {
    if (next.lower === "side" || next.lower === "hand") return true;
  }
  if (prev?.lower === "on") return true;
  if ((prev?.lower === "your" || prev?.lower === "the") && prev2?.lower === "on") return true;
  // "to your left" / "to the left" describe a side unless a movement verb came first.
  if ((prev?.lower === "your" || prev?.lower === "the") && prev2?.lower === "to") {
    return !hasMovementBefore;
  }
  return false;
}

function nearestLandmark(
  tokenIndex: number,
  landmarks: readonly ExtractedLandmark[],
  candidates: readonly number[],
): number | undefined {
  let best: number | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const li of candidates) {
    const l = landmarks[li];
    if (l === undefined) continue;
    const d =
      tokenIndex < l.tokenStart
        ? l.tokenStart - tokenIndex
        : tokenIndex >= l.tokenEnd
          ? tokenIndex - (l.tokenEnd - 1)
          : 0;
    if (d < bestDistance) {
      best = li;
      bestDistance = d;
    }
  }
  return best;
}

function parseClause(
  stream: TokenStream,
  landmarks: readonly ExtractedLandmark[],
  clause: Clause,
): Omit<ParsedInstruction, "index"> | undefined {
  const { tokens, text } = stream;
  const first = tokens[clause.tokenStart];
  const last = tokens[clause.tokenEnd - 1];
  if (first === undefined || last === undefined) return undefined;

  const span: SourceSpan = { start: first.start, end: last.end };
  const clauseText = text.slice(span.start, span.end);

  const landmarkIndexes: number[] = [];
  landmarks.forEach((l, li) => {
    if (l.tokenStart >= clause.tokenStart && l.tokenStart < clause.tokenEnd) landmarkIndexes.push(li);
  });
  const insideLandmark = (i: number): boolean =>
    landmarkIndexes.some((li) => {
      const l = landmarks[li];
      return l !== undefined && i >= l.tokenStart && i < l.tokenEnd;
    });

  const actions: ParsedAction[] = [];
  const directions: DirectionMention[] = [];

  for (let i = clause.tokenStart; i < clause.tokenEnd; i++) {
    const t = tokens[i];
    if (t === undefined || insideLandmark(i)) continue;
    const kind = t.lower === "park" || t.lower === "parking" ? "PARK" : ACTION_WORDS.get(t.lower);
    if (kind !== undefined) {
      actions.push({ kind, text: t.text, span: { start: t.start, end: t.end }, tokenIndex: i });
      continue;
    }
    let direction: Direction | undefined;
    if (t.lower === "left") direction = "LEFT";
    else if (t.lower === "straight") direction = "STRAIGHT";
    else if (t.lower === "right") {
      const next = tokens[i + 1];
      const prev = i > clause.tokenStart ? tokens[i - 1] : undefined;
      const intensifier =
        next !== undefined &&
        next.sentenceIndex === t.sentenceIndex &&
        RIGHT_INTENSIFIED_BY.has(next.lower) &&
        !(prev !== undefined && ACTION_WORDS.has(prev.lower));
      if (!intensifier) direction = "RIGHT";
    }
    if (direction === undefined) continue;

    const mention = { direction, text: t.text, span: { start: t.start, end: t.end }, tokenIndex: i };
    const movementBefore = actions.some((a) => MOVEMENT_FOR_SIDE.has(a.kind));
    if (direction !== "STRAIGHT" && isSideMention(tokens, i, clause.tokenStart, movementBefore)) {
      const li = nearestLandmark(i, landmarks, landmarkIndexes);
      directions.push(li !== undefined ? { ...mention, role: "SIDE", landmarkIndex: li } : { ...mention, role: "SIDE" });
    } else {
      directions.push({ ...mention, role: "TURN" });
    }
  }

  const hay = clauseText.replace(/\u2019/g, "'");
  const distanceHints: DistanceHint[] = [
    ...matchAll(NUMERIC_HINT_SOURCE, "gi", hay, span.start).map((h) => ({ ...h, kind: "NUMERIC" as const })),
    ...matchAll(QUALITATIVE_HINT_SOURCE, "gi", hay, span.start).map((h) => ({ ...h, kind: "QUALITATIVE" as const })),
  ].sort((a, b) => a.span.start - b.span.start);

  // Overlapping matches ("you feel" and "feel it") are merged into one mention.
  const vagueMentions: VagueMention[] = [];
  const rawVague = VAGUE_SOURCES.flatMap((src) => matchAll(src, "gi", hay, span.start)).sort(
    (a, b) => a.span.start - b.span.start || b.span.end - a.span.end,
  );
  for (const m of rawVague) {
    const prev = vagueMentions[vagueMentions.length - 1];
    if (prev !== undefined && m.span.start < prev.span.end) {
      if (m.span.end > prev.span.end) {
        const merged = { start: prev.span.start, end: m.span.end };
        vagueMentions[vagueMentions.length - 1] = { text: text.slice(merged.start, merged.end), span: merged };
      }
    } else {
      vagueMentions.push(m);
    }
  }

  // A greeting or sign-off is not a step.
  if (
    actions.length === 0 &&
    directions.length === 0 &&
    landmarkIndexes.length === 0 &&
    vagueMentions.length === 0 &&
    PLEASANTRY.test(clauseText)
  ) {
    return undefined;
  }

  return {
    text: clauseText,
    span,
    sentenceIndex: clause.sentenceIndex,
    tokenStart: clause.tokenStart,
    tokenEnd: clause.tokenEnd,
    actions,
    directions,
    landmarkIndexes,
    distanceHints,
    vagueMentions,
    tooLong: clauseText.length > MAX_INSTRUCTION_LENGTH || landmarkIndexes.length > MAX_CUES_PER_CHECKPOINT,
  };
}

/**
 * Parses directions into ordered instructions, one per clause. `landmarks`
 * should come from `extractLandmarks` followed by `dropActionLandmarks`.
 */
export function parseInstructions(
  stream: TokenStream,
  landmarks: readonly ExtractedLandmark[],
): ParsedInstruction[] {
  const out: ParsedInstruction[] = [];
  for (const clause of splitClauses(stream)) {
    const parsed = parseClause(stream, landmarks, clause);
    if (parsed !== undefined) out.push({ ...parsed, index: out.length });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Helpers and checkpoint candidates
// ---------------------------------------------------------------------------

/** Distinct directions the traveler is told to take in this instruction. */
export function turnDirections(instruction: ParsedInstruction): Direction[] {
  const set = new Set<Direction>();
  for (const d of instruction.directions) if (d.role === "TURN") set.add(d.direction);
  return [...set];
}

export function hasAction(instruction: ParsedInstruction, ...kinds: ActionKind[]): boolean {
  return instruction.actions.some((a) => kinds.includes(a.kind));
}

/**
 * One checkpoint candidate per instruction. The instruction is the author's own
 * clause and the cues are the author's own landmark descriptions. Candidates may
 * be incomplete (no cue); the ambiguity detector flags those for the author.
 */
export function buildCheckpointCandidates(
  instructions: readonly ParsedInstruction[],
  landmarks: readonly ExtractedLandmark[],
): CheckpointCandidate[] {
  return instructions.map((inst) => {
    const landmarkCues = inst.landmarkIndexes
      .slice(0, MAX_CUES_PER_CHECKPOINT)
      .flatMap((li) => {
        const l = landmarks[li];
        // The cue id equals the landmark id so an author's answer about the
        // landmark can be applied to the cue (see routeDraftBuilder.ts).
        return l === undefined ? [] : [{ id: landmarkIdFor(l.index, l.span.start), description: l.description }];
      });
    return {
      id: checkpointIdFor(inst.index, inst.span.start),
      instruction: inst.text.slice(0, MAX_INSTRUCTION_LENGTH),
      landmarkCues,
    };
  });
}
