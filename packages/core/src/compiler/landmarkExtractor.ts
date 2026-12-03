// Pattern-based landmark extraction. Pure and deterministic, no I/O.
//
// Only words the author wrote are ever returned. Each landmark's description
// is a slice of the source text and `span` points back at it. Nothing is
// invented: no distances, street names, bearings or extra landmarks.

import type { CandidateLandmark, Confidence } from "../types/index";
import type { Token, TokenStream } from "./tokenizer";

export interface SourceSpan {
  /** Start offset (inclusive) in the original text. */
  readonly start: number;
  /** End offset (exclusive) in the original text. */
  readonly end: number;
}

export type RelationKind =
  | "AT"
  | "BEHIND"
  | "OPPOSITE"
  | "AFTER"
  | "BEFORE"
  | "NEAR"
  | "BESIDE"
  | "IN_FRONT_OF"
  | "UNDER"
  | "REACH"
  | "SEE"
  | "PASS";

/** The word(s) that tie a landmark to the traveler ("behind", "just before", "reach"). */
export interface LandmarkRelation {
  readonly kind: RelationKind;
  /** Source text of the relation phrase. */
  readonly text: string;
  readonly span: SourceSpan;
  /** True for "just before" / "just after". */
  readonly immediate: boolean;
}

export type ConfidenceReason =
  | "NAMED"
  | "DESCRIPTOR"
  | "ORDINAL"
  | "GENERIC"
  | "VAGUE_MODIFIER"
  | "DEFINITE"
  | "INDEFINITE"
  | "HEDGED";

export type LandmarkKind = "HEAD_NOUN" | "PROPER_NAME";

export interface ExtractedLandmark {
  /** Order of appearance in the text (0-based). */
  readonly index: number;
  /** Whitespace-normalised source text of the landmark (1..500 chars). */
  readonly description: string;
  /** Exact slice of the original text at `span`. */
  readonly sourceText: string;
  readonly span: SourceSpan;
  readonly sentenceIndex: number;
  /** Token range in `TokenStream.tokens`: [tokenStart, tokenEnd). */
  readonly tokenStart: number;
  readonly tokenEnd: number;
  readonly kind: LandmarkKind;
  /** Lower-cased head noun phrase, e.g. "bus stop". Empty for proper names. */
  readonly head: string;
  /** Lower-cased modifiers in source order, e.g. ["blue"]. */
  readonly modifiers: readonly string[];
  readonly confidence: Confidence;
  readonly confidenceReasons: readonly ConfidenceReason[];
  readonly relation?: LandmarkRelation;
}

/** Same as `CandidateLandmark` plus nothing else; ids come from the caller (core has no randomness). */
export function toCandidateLandmark(landmark: ExtractedLandmark, id: string): CandidateLandmark {
  return { id, description: landmark.description, confidence: landmark.confidence };
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

const MAX_DESCRIPTION = 500;
const MAX_MODIFIERS = 3;

const HEAD_PHRASES: readonly (readonly string[])[] = [
  ["bus", "stop"], ["busstop"], ["filling", "station"], ["petrol", "station"], ["gas", "station"],
  ["police", "station"], ["fire", "station"], ["traffic", "light"], ["speed", "bump"],
  ["motor", "park"], ["car", "wash"], ["water", "tank"], ["overhead", "bridge"],
  ["mechanic", "workshop"], ["mechanic", "village"], ["primary", "school"], ["secondary", "school"],
  ["round", "about"], ["burial", "ground"],
  ["junction"], ["t-junction"], ["roundabout"], ["gate"], ["bridge"], ["flyover"], ["underpass"],
  ["kiosk"], ["shop"], ["store"], ["supermarket"], ["market"], ["stall"], ["church"], ["mosque"],
  ["school"], ["hospital"], ["clinic"], ["pharmacy"], ["bank"], ["atm"], ["hotel"], ["restaurant"],
  ["bar"], ["building"], ["house"], ["compound"], ["estate"], ["tree"], ["pole"], ["transformer"],
  ["borehole"], ["canal"], ["gutter"], ["drainage"], ["fence"], ["wall"], ["signboard"],
  ["billboard"], ["barbershop"], ["salon"], ["workshop"], ["garage"], ["park"], ["field"],
  ["roadblock"], ["stream"], ["mill"],
];

const HEADS_BY_FIRST_WORD: ReadonlyMap<string, readonly (readonly string[])[]> = (() => {
  const map = new Map<string, (readonly string[])[]>();
  const sorted = [...HEAD_PHRASES].sort((a, b) => b.length - a.length);
  for (const phrase of sorted) {
    const first = phrase[0];
    if (first === undefined) continue;
    const list = map.get(first) ?? [];
    list.push(phrase);
    map.set(first, list);
  }
  return map;
})();

const DEFINITE_DETERMINERS: ReadonlySet<string> = new Set([
  "the", "that", "this", "those", "these", "his", "her", "their", "our", "my", "your",
]);
const INDEFINITE_DETERMINERS: ReadonlySet<string> = new Set([
  "a", "an", "one", "some", "any", "another",
]);

/** Words that can never be part of a landmark phrase. */
const BOUNDARY_WORDS: ReadonlySet<string> = new Set([
  "and", "or", "but", "then", "till", "until", "at", "by", "on", "in", "of", "to", "from", "with",
  "near", "behind", "opposite", "after", "before", "beside", "next", "front", "just", "go", "going",
  "walk", "turn", "take", "pass", "reach", "reaching", "see", "meet", "enter", "continue", "keep",
  "you", "will", "i", "we", "it", "is", "are", "be", "na", "for", "left", "right", "straight",
  "down", "up", "along", "across", "past", "over", "under", "into", "out", "if", "when", "where",
  "which", "there", "here", "close", "inside", "outside", "come", "stop", "look", "ask", "dey",
  "no", "not", "maybe", "perhaps", "again", "now", "so", "small-small",
]);

const VAGUE_MODIFIERS: ReadonlySet<string> = new Set([
  "big", "small", "large", "old", "new", "long", "short", "nice", "little", "tiny", "huge",
  "normal", "plain", "certain", "other", "particular", "kind", "sort",
]);

const ORDINALS: ReadonlySet<string> = new Set([
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "last", "next-to-last", "1st", "2nd", "3rd", "4th", "5th", "two", "three", "four", "five",
]);

const TITLES: ReadonlySet<string> = new Set([
  "mr", "mrs", "ms", "dr", "prof", "madam", "alhaji", "alhaja", "chief", "pastor", "oga", "mama",
  "papa", "baba", "aunty", "uncle", "engr", "sir", "brother", "sister", "mallam", "imam",
]);

/** Common descriptive words that may start a sentence without being a name. */
const COMMON_MODIFIERS: ReadonlySet<string> = new Set([
  "blue", "red", "green", "white", "black", "yellow", "orange", "brown", "purple", "pink", "grey",
  "gray", "cream", "wooden", "zinc", "iron", "concrete", "metal", "painted", "unfinished", "tall",
  ...VAGUE_MODIFIERS, ...ORDINALS,
]);

const HEDGE_WORDS: ReadonlySet<string> = new Set(["maybe", "perhaps", "somewhere", "probably"]);
const HEDGE_PHRASES: readonly (readonly string[])[] = [
  ["i", "think"], ["not", "sure"], ["something", "like"], ["i", "forget"], ["i", "no", "remember"],
  ["i", "dont", "remember"], ["i", "don't", "remember"], ["if", "i", "remember"],
];

interface RelationPattern {
  readonly words: readonly string[];
  readonly kind: RelationKind;
  readonly immediate: boolean;
}

const RELATION_PATTERNS: readonly RelationPattern[] = (
  [
    { words: ["just", "before"], kind: "BEFORE", immediate: true },
    { words: ["just", "after"], kind: "AFTER", immediate: true },
    { words: ["right", "after"], kind: "AFTER", immediate: true },
    { words: ["in", "front", "of"], kind: "IN_FRONT_OF", immediate: false },
    { words: ["next", "to"], kind: "BESIDE", immediate: false },
    { words: ["close", "to"], kind: "NEAR", immediate: false },
    { words: ["opposite"], kind: "OPPOSITE", immediate: false },
    { words: ["behind"], kind: "BEHIND", immediate: false },
    { words: ["beside"], kind: "BESIDE", immediate: false },
    { words: ["near"], kind: "NEAR", immediate: false },
    { words: ["after"], kind: "AFTER", immediate: false },
    { words: ["before"], kind: "BEFORE", immediate: false },
    { words: ["under"], kind: "UNDER", immediate: false },
    { words: ["reach"], kind: "REACH", immediate: false },
    { words: ["reaching"], kind: "REACH", immediate: false },
    { words: ["till"], kind: "REACH", immediate: false },
    { words: ["until"], kind: "REACH", immediate: false },
    { words: ["see"], kind: "SEE", immediate: false },
    { words: ["meet"], kind: "SEE", immediate: false },
    { words: ["pass"], kind: "PASS", immediate: false },
    { words: ["at"], kind: "AT", immediate: false },
    { words: ["by"], kind: "AT", immediate: false },
  ] satisfies RelationPattern[]
)
  .slice()
  .sort((a, b) => b.words.length - a.words.length);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface HeadMatch {
  readonly start: number; // token index
  readonly end: number; // exclusive
}

function matchesAt(tokens: readonly Token[], at: number, words: readonly string[], end: number): boolean {
  if (at + words.length > end) return false;
  return words.every((w, k) => tokens[at + k]?.lower === w);
}

function findHeadMatches(tokens: readonly Token[], from: number, to: number): HeadMatch[] {
  const out: HeadMatch[] = [];
  let i = from;
  while (i < to) {
    const candidates = HEADS_BY_FIRST_WORD.get(tokens[i]?.lower ?? "");
    const hit = candidates?.find((words) => matchesAt(tokens, i, words, to));
    if (hit !== undefined) {
      out.push({ start: i, end: i + hit.length });
      i += hit.length;
    } else {
      i++;
    }
  }
  return out;
}

/** Merges adjacent head matches ("church gate") into one run; earlier parts become modifiers. */
function groupRuns(matches: readonly HeadMatch[]): { parts: HeadMatch[] }[] {
  const runs: { parts: HeadMatch[] }[] = [];
  for (const m of matches) {
    const last = runs[runs.length - 1];
    const lastPart = last?.parts[last.parts.length - 1];
    if (last !== undefined && lastPart !== undefined && lastPart.end === m.start) last.parts.push(m);
    else runs.push({ parts: [m] });
  }
  return runs;
}

function isHedged(tokens: readonly Token[], from: number, to: number): boolean {
  for (let i = from; i < to; i++) {
    if (HEDGE_WORDS.has(tokens[i]?.lower ?? "")) return true;
    if (HEDGE_PHRASES.some((p) => matchesAt(tokens, i, p, to))) return true;
  }
  return false;
}

function findRelation(
  stream: TokenStream,
  phraseStart: number,
  floor: number,
): LandmarkRelation | undefined {
  const { tokens, text } = stream;
  let end = phraseStart; // exclusive end of the region to match backwards from
  while (end > floor && tokens[end - 1]?.lower === "na") end--;
  for (const pattern of RELATION_PATTERNS) {
    const len = pattern.words.length;
    const start = end - len;
    if (start >= floor && matchesAt(tokens, start, pattern.words, end)) {
      const first = tokens[start];
      const last = tokens[end - 1];
      if (first === undefined || last === undefined) continue;
      return {
        kind: pattern.kind,
        text: text.slice(first.start, last.end),
        span: { start: first.start, end: last.end },
        immediate: pattern.immediate,
      };
    }
  }
  return undefined;
}

function isNamedToken(t: Token): boolean {
  if (TITLES.has(t.lower)) return true;
  if (/'s$/.test(t.lower)) return true;
  if (!t.isCapitalized) return false;
  return t.sentenceTokenIndex > 0 || !COMMON_MODIFIERS.has(t.lower);
}

const DEMOTE: Readonly<Record<Confidence, Confidence>> = { High: "Medium", Medium: "Low", Low: "Low" };

interface Scored {
  readonly confidence: Confidence;
  readonly reasons: ConfidenceReason[];
}

function score(
  modifiers: readonly Token[],
  determiner: string | undefined,
  hedged: boolean,
): Scored {
  const reasons: ConfidenceReason[] = [];
  const named = modifiers.some(isNamedToken);
  const descriptor = modifiers.some(
    (t) => !isNamedToken(t) && !VAGUE_MODIFIERS.has(t.lower) && !ORDINALS.has(t.lower),
  );
  const ordinal = modifiers.some((t) => ORDINALS.has(t.lower));
  const vague = modifiers.some((t) => VAGUE_MODIFIERS.has(t.lower));
  const definite = determiner !== undefined && DEFINITE_DETERMINERS.has(determiner);
  const indefinite = determiner !== undefined && INDEFINITE_DETERMINERS.has(determiner);

  let level: Confidence;
  if (named) {
    reasons.push("NAMED");
    level = "High";
  } else if (descriptor) {
    reasons.push("DESCRIPTOR");
    level = definite ? "High" : "Medium";
  } else if (ordinal) {
    reasons.push("ORDINAL");
    level = "Medium";
  } else {
    reasons.push("GENERIC");
    level = "Low";
  }
  if (vague) reasons.push("VAGUE_MODIFIER");
  if (definite) reasons.push("DEFINITE");
  if (indefinite) {
    reasons.push("INDEFINITE");
    if (level === "High") level = "Medium";
  }
  if (hedged) {
    reasons.push("HEDGED");
    level = DEMOTE[level];
  }
  return { confidence: level, reasons };
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

/**
 * Extracts landmark candidates from a token stream. Output is ordered by
 * position in the text and is a pure function of the input.
 */
export function extractLandmarks(stream: TokenStream): ExtractedLandmark[] {
  const { tokens, text } = stream;
  const out: ExtractedLandmark[] = [];

  for (const sentence of stream.sentences) {
    const hedged = isHedged(tokens, sentence.tokenStart, sentence.tokenEnd);
    const matches = findHeadMatches(tokens, sentence.tokenStart, sentence.tokenEnd);
    const found: ExtractedLandmark[] = [];
    let floor = sentence.tokenStart;

    for (const run of groupRuns(matches)) {
      const first = run.parts[0];
      const lastPart = run.parts[run.parts.length - 1];
      if (first === undefined || lastPart === undefined) continue;
      const headPart = lastPart;

      // Earlier head words in a compound ("church" in "church gate") act as modifiers.
      const compoundTokens = tokens.slice(first.start, headPart.start);

      // Walk backwards for modifiers and a determiner.
      const lead: Token[] = [];
      let j = first.start - 1;
      while (j >= floor && lead.length < MAX_MODIFIERS) {
        const t = tokens[j];
        if (t === undefined) break;
        if (BOUNDARY_WORDS.has(t.lower) || DEFINITE_DETERMINERS.has(t.lower) || INDEFINITE_DETERMINERS.has(t.lower)) break;
        lead.unshift(t);
        j--;
      }
      const detToken = j >= floor ? tokens[j] : undefined;
      const determiner =
        detToken !== undefined &&
        (DEFINITE_DETERMINERS.has(detToken.lower) || INDEFINITE_DETERMINERS.has(detToken.lower))
          ? detToken.lower
          : undefined;

      // Trim leading modifiers until the description fits the schema limit.
      const headTokens = tokens.slice(headPart.start, headPart.end);
      let mods = [...lead];
      const build = (m: readonly Token[]): { start: number; end: number } | undefined => {
        const s = m[0] ?? compoundTokens[0] ?? headTokens[0];
        const e = headTokens[headTokens.length - 1];
        return s !== undefined && e !== undefined ? { start: s.start, end: e.end } : undefined;
      };
      let span = build(mods);
      while (span !== undefined && normalizeWhitespace(text.slice(span.start, span.end)).length > MAX_DESCRIPTION && mods.length > 0) {
        mods = mods.slice(1);
        span = build(mods);
      }
      if (span === undefined) continue;
      const sourceText = text.slice(span.start, span.end);
      const description = normalizeWhitespace(sourceText);
      if (description.length === 0 || description.length > MAX_DESCRIPTION) continue;

      const firstPhraseToken = mods[0] ?? compoundTokens[0] ?? headTokens[0];
      const phraseStartIdx = firstPhraseToken?.index ?? first.start;
      const relationFrom = determiner !== undefined && detToken !== undefined ? detToken.index : phraseStartIdx;
      const relation = findRelation(stream, relationFrom, floor);

      const scored = score([...mods, ...compoundTokens], determiner, hedged);
      const modifierWords = [...mods, ...compoundTokens].map((t) => t.lower);
      const base = {
        index: 0,
        description,
        sourceText,
        span,
        sentenceIndex: sentence.index,
        tokenStart: phraseStartIdx,
        tokenEnd: headPart.end,
        kind: "HEAD_NOUN" as const,
        head: headTokens.map((t) => t.lower).join(" "),
        modifiers: modifierWords,
        confidence: scored.confidence,
        confidenceReasons: scored.reasons,
      };
      found.push(relation !== undefined ? { ...base, relation } : base);
      floor = headPart.end;
    }

    // Capitalised place names after a relation word ("reach Shoprite").
    const taken = (i: number): boolean => found.some((l) => i >= l.tokenStart && i < l.tokenEnd);
    for (let i = sentence.tokenStart; i < sentence.tokenEnd; i++) {
      const t = tokens[i];
      if (t === undefined || taken(i) || !t.isCapitalized || t.sentenceTokenIndex === 0) continue;
      if (BOUNDARY_WORDS.has(t.lower) || DEFINITE_DETERMINERS.has(t.lower)) continue;
      // Extend over consecutive capitalised, free tokens.
      let e = i + 1;
      while (e < sentence.tokenEnd) {
        const n = tokens[e];
        if (n === undefined || taken(e) || !n.isCapitalized || BOUNDARY_WORDS.has(n.lower)) break;
        e++;
      }
      const relation = findRelation(stream, i, sentence.tokenStart);
      const lastTok = tokens[e - 1];
      if (relation === undefined || lastTok === undefined) {
        i = e - 1;
        continue;
      }
      const span = { start: t.start, end: lastTok.end };
      const sourceText = text.slice(span.start, span.end);
      const description = normalizeWhitespace(sourceText);
      if (description.length <= MAX_DESCRIPTION) {
        found.push({
          index: 0,
          description,
          sourceText,
          span,
          sentenceIndex: sentence.index,
          tokenStart: i,
          tokenEnd: e,
          kind: "PROPER_NAME",
          head: "",
          modifiers: [],
          confidence: hedged ? "Low" : "Medium",
          confidenceReasons: hedged ? ["NAMED", "HEDGED"] : ["NAMED"],
          relation,
        });
      }
      i = e - 1;
    }

    found.sort((a, b) => a.span.start - b.span.start);
    out.push(...found);
  }

  return out.map((l, index) => ({ ...l, index }));
}
