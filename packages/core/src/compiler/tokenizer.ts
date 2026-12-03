// Pure, deterministic tokenizer. No I/O. Every token and sentence keeps its
// character offsets into the original text so later stages can point back at
// the author's own words (source-grounded references).

export interface Token {
  /** Position in `TokenStream.tokens`. */
  readonly index: number;
  /** Exact source text of the word. */
  readonly text: string;
  /** Lower-cased, with curly apostrophes normalised to `'`. */
  readonly lower: string;
  /** Start offset (inclusive) in the original text. */
  readonly start: number;
  /** End offset (exclusive) in the original text. */
  readonly end: number;
  readonly sentenceIndex: number;
  /** Position of the token inside its sentence (0 = first word). */
  readonly sentenceTokenIndex: number;
  /** True when the first letter is an upper-case letter. */
  readonly isCapitalized: boolean;
}

export interface Sentence {
  readonly index: number;
  /** Trimmed sentence text (terminal punctuation included). */
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** Index of the first token of this sentence in `TokenStream.tokens`. */
  readonly tokenStart: number;
  /** Index one past the last token of this sentence. */
  readonly tokenEnd: number;
}

export interface TokenStream {
  readonly text: string;
  readonly sentences: readonly Sentence[];
  readonly tokens: readonly Token[];
}

/** Abbreviations whose trailing full stop does not end a sentence. */
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  "mr", "mrs", "ms", "dr", "prof", "st", "rd", "no", "engr", "capt", "rev", "sgt",
]);

const WORD_RE = /[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu;
const BOUNDARY_RE = /[.!?]+(?=\s|$)|[\r\n]+/g;

interface RawSpan {
  readonly start: number;
  readonly end: number;
}

function splitSentenceSpans(text: string): RawSpan[] {
  const spans: RawSpan[] = [];
  let segStart = 0;

  const pushSegment = (from: number, to: number): void => {
    let s = from;
    let e = to;
    while (s < e && /\s/.test(text.charAt(s))) s++;
    while (e > s && /\s/.test(text.charAt(e - 1))) e--;
    if (e > s) spans.push({ start: s, end: e });
  };

  BOUNDARY_RE.lastIndex = 0;
  for (let m = BOUNDARY_RE.exec(text); m !== null; m = BOUNDARY_RE.exec(text)) {
    const isPunct = !/[\r\n]/.test(m[0]);
    const matchEnd = m.index + m[0].length;
    if (isPunct) {
      const segment = text.slice(segStart, m.index);
      if (m[0] === ".") {
        const lastWord = /(\p{L}+)$/u.exec(segment)?.[1]?.toLowerCase();
        if (lastWord !== undefined && ABBREVIATIONS.has(lastWord)) continue;
        // "1. Turn left" is a list marker, not a sentence.
        if (/^\s*\d+$/.test(segment)) continue;
      }
      pushSegment(segStart, matchEnd);
    } else {
      pushSegment(segStart, m.index);
    }
    segStart = matchEnd;
  }
  pushSegment(segStart, text.length);
  return spans;
}

/** Splits text into sentences and words, keeping offsets into `text`. */
export function tokenize(text: string): TokenStream {
  const tokens: Token[] = [];
  const sentences: Sentence[] = [];

  for (const span of splitSentenceSpans(text)) {
    const sentenceIndex = sentences.length;
    const tokenStart = tokens.length;
    const segment = text.slice(span.start, span.end);
    WORD_RE.lastIndex = 0;
    for (let m = WORD_RE.exec(segment); m !== null; m = WORD_RE.exec(segment)) {
      const start = span.start + m.index;
      tokens.push({
        index: tokens.length,
        text: m[0],
        lower: m[0].toLowerCase().replace(/\u2019/g, "'"),
        start,
        end: start + m[0].length,
        sentenceIndex,
        sentenceTokenIndex: tokens.length - tokenStart,
        isCapitalized: /^\p{Lu}/u.test(m[0]),
      });
    }
    if (tokens.length === tokenStart) continue; // no words: not a sentence
    sentences.push({
      index: sentenceIndex,
      text: segment,
      start: span.start,
      end: span.end,
      tokenStart,
      tokenEnd: tokens.length,
    });
  }

  return { text, sentences, tokens };
}
