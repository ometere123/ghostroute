// Pure helpers for source-grounded comparison on the review screen. Question text from the compiler
// quotes the author's own words in double quotes, so the quoted parts are the excerpts. Nothing here
// invents text: every excerpt is a substring of what the author wrote (or is skipped).
import type { ClarificationQuestion } from '@ghostroute/core';

/** Quoted excerpts in a question's text, with the "…" clip marker removed. */
export function excerptsForQuestion(question: Pick<ClarificationQuestion, 'text'>): string[] {
  const out: string[] = [];
  for (const m of question.text.matchAll(/"([^"]+)"/g)) {
    const cleaned = (m[1] ?? '').replace(/…$/, '').trim();
    if (cleaned.length > 0 && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

export interface TextSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Splits `text` into segments, marking the places where any excerpt occurs. Matching ignores
 * differences in whitespace (the compiler flattens it) and letter case is kept exact.
 * Overlapping matches are merged. Segments always join back to the original text.
 */
export function highlightSegments(text: string, excerpts: readonly string[]): TextSegment[] {
  const ranges: Array<[number, number]> = [];
  for (const ex of excerpts) {
    const words = ex.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    const re = new RegExp(words.map(escapeRegExp).join('\\s+'), 'g');
    for (const m of text.matchAll(re)) ranges.push([m.index, m.index + m[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const segments: TextSegment[] = [];
  let pos = 0;
  for (const [s, e] of merged) {
    if (s > pos) segments.push({ text: text.slice(pos, s), highlighted: false });
    segments.push({ text: text.slice(s, e), highlighted: true });
    pos = e;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), highlighted: false });
  return segments;
}
