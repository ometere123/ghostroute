// <ClarificationQuestionCard question excerpts? onResolve />
// One clarification question. The author resolves it by clicking a proposed answer (resolves at once)
// or by typing free text of at least 3 trimmed characters. A resolved card shows the answer with an
// "Edit answer" action. Only the author's own selection or text ever resolves a question.
//
// `onResolve(questionId, answer)` should return the core ResolveQuestionResult (or anything with `ok`
// and, on failure, a `message`). The card shows that message inline when the call fails.
import { MIN_FREE_TEXT_ANSWER_LENGTH, type ClarificationQuestion } from '@ghostroute/core';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Input } from './ui';
import { GhostCheckpoint } from './illustrated/GhostCheckpoint';

export type ResolveOutcome = { ok: true } | { ok: false; message: string };

export interface ClarificationQuestionCardProps {
  question: ClarificationQuestion;
  /** The author's own words that triggered the question. Shown as text, never as HTML. */
  excerpts?: readonly string[];
  onResolve: (questionId: string, answer: string) => ResolveOutcome;
  /**
   * Place candidates from a lookup (Workflow B). Each is a button the author must press; none is
   * pre-selected, so only an explicit click resolves the question.
   */
  candidates?: readonly PlaceChoice[];
  /** Shows the "unmapped" choice. Resolves with UNMAPPED_ANSWER and never adds a coordinate. */
  allowUnmapped?: boolean;
  className?: string;
}

export interface PlaceChoice {
  id: string;
  label: string;
  /** Optional extra text such as the place type. */
  detail?: string;
}

export const UNMAPPED_ANSWER = 'Not on the map';

export const ANSWER_TOO_SHORT_MESSAGE = `Please write at least ${MIN_FREE_TEXT_ANSWER_LENGTH} characters, or pick one of the suggested answers.`;

export function ClarificationQuestionCard({ question, excerpts = [], onResolve, candidates = [], allowUnmapped = false, className = '' }: ClarificationQuestionCardProps) {
  const uid = useId();
  const excerptId = `${uid}-excerpt`;
  const hintId = `${uid}-hint`;
  const resolved = question.status === 'RESOLVED';
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  function submit(answer: string): boolean {
    const outcome = onResolve(question.id, answer);
    if (outcome.ok) {
      setError(null);
      setEditing(false);
      setText('');
      setAnnouncement(`Answer saved: ${answer.trim()}`);
      return true;
    }
    setError(outcome.message);
    return false;
  }

  function handleFreeText(e: FormEvent) {
    e.preventDefault();
    if (text.trim().length < MIN_FREE_TEXT_ANSWER_LENGTH) {
      setError(ANSWER_TOO_SHORT_MESSAGE);
      return;
    }
    submit(text);
  }

  function startEditing() {
    setText(question.answer ?? '');
    setError(null);
    setAnnouncement('');
    setEditing(true);
  }

  const showForm = !resolved || editing;
  const proposed = question.proposedAnswers ?? [];
  const tone = resolved && !editing ? 'bg-leafGreen-tint' : 'bg-ghostPurple-tint';

  return (
    <fieldset
      data-testid="clarification-card"
      data-status={question.status}
      aria-describedby={excerpts.length > 0 ? `${excerptId} ${hintId}` : hintId}
      className={`m-0 min-w-0 rounded-lg border-2 border-inkCharcoal p-4 text-inkCharcoal shadow-sticker-sm ${tone} ${className}`}
    >
      <legend className="max-w-full px-2 text-lg font-bold">
        <span className="flex items-start gap-2">
          {resolved && !editing ? (
            <span aria-hidden="true">✓</span>
          ) : (
            <GhostCheckpoint variant="uncertain" size={32} showLabel={false} label="Unanswered question" />
          )}
          <span>{question.text}</span>
        </span>
      </legend>

      {excerpts.length > 0 ? (
        <div id={excerptId} className="mb-3">
          <p className="m-0 text-sm font-semibold">You wrote:</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {excerpts.map((ex) => (
              <li key={ex}>
                <blockquote className="m-0 rounded-md border-l-4 border-inkCharcoal bg-sunshine-tint px-3 py-1 text-base">
                  {ex}
                </blockquote>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p id={hintId} className="m-0 mb-2 text-sm">
        {resolved && !editing
          ? 'Answered. You can change your answer at any time.'
          : 'Only you can answer this. Pick a suggestion or write your own answer.'}
      </p>

      {resolved && !editing ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="m-0 min-w-0 break-words rounded-md border-2 border-inkCharcoal bg-paper px-3 py-2 text-base">
            <span className="font-semibold">Your answer:</span> {question.answer}
          </p>
          <Button variant="secondary" onClick={startEditing} aria-label={`Edit answer: ${question.text}`}>
            Edit answer
          </Button>
        </div>
      ) : null}

      {showForm ? (
        <div className="flex flex-col gap-3">
          {proposed.length > 0 ? (
            <div role="group" aria-label="Suggested answers" className="flex flex-wrap gap-2">
              {proposed.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => submit(p)}
                  className="min-h-[44px] min-w-[44px] max-w-full break-words rounded-full border-2 border-inkCharcoal bg-warmCream px-4 py-2 text-left text-base font-semibold text-inkCharcoal hover:bg-sunshine focus-visible:outline-none focus-visible:shadow-focus"
                >
                  {p}
                </button>
              ))}
            </div>
          ) : null}
          {candidates.length > 0 || allowUnmapped ? (
            <div role="group" aria-label="Place candidates" className="flex flex-col gap-2">
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  data-testid="place-candidate"
                  onClick={() => submit(c.label)}
                  className="min-h-[44px] max-w-full break-words rounded-md border-2 border-inkCharcoal bg-warmCream px-4 py-2 text-left text-base font-semibold text-inkCharcoal hover:bg-sunshine focus-visible:outline-none focus-visible:shadow-focus"
                >
                  {c.label}
                  {c.detail ? <span className="block text-sm font-normal">{c.detail}</span> : null}
                </button>
              ))}
              {allowUnmapped ? (
                <button
                  type="button"
                  data-testid="place-unmapped"
                  onClick={() => submit(UNMAPPED_ANSWER)}
                  className="min-h-[44px] max-w-full rounded-md border-2 border-dashed border-inkCharcoal bg-paper px-4 py-2 text-left text-base font-semibold text-inkCharcoal hover:bg-sunshine focus-visible:outline-none focus-visible:shadow-focus"
                >
                  None of these / unmapped
                </button>
              ) : null}
            </div>
          ) : null}
          <form onSubmit={handleFreeText} noValidate className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              ref={inputRef}
              label="Your own answer"
              description={`At least ${MIN_FREE_TEXT_ANSWER_LENGTH} characters.`}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (error) setError(null);
              }}
              error={error}
              autoComplete="off"
              wrapperClassName="flex-1"
            />
            <Button type="submit" className="sm:mb-6">
              Save answer
            </Button>
            {editing ? (
              <Button variant="ghost" className="sm:mb-6" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </form>
        </div>
      ) : null}

      <p role="status" aria-live="polite" className="m-0 mt-2 text-sm font-semibold">
        {announcement}
      </p>
    </fieldset>
  );
}
