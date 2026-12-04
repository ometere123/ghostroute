// <AmbiguityReviewScreen /> at /create/review, inside <DraftProvider> and a Router.
// Shows the author's original directions with the words behind each question highlighted, one
// ClarificationQuestionCard per question, and the publish-gate summary. Unresolved questions block
// publishing, not editing, so "Continue to checkpoints" is always available.
import type { PublishGateIssue } from '@ghostroute/core';
import { useMemo } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { ClarificationQuestionCard } from '../../components/ClarificationQuestionCard';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { Button } from '../../components/ui';
import { useDraft } from '../../store/draftStore';
import { GeoContextPanel } from '../GeoContext/GeoContext';
import { CompilerSourceBadge } from './CompilerSourceBadge';
import { excerptsForQuestion, highlightSegments } from './excerpts';
import { ValidationGatePanel } from './ValidationGatePanel';

export function AmbiguityReviewScreen() {
  const navigate = useNavigate();
  const { state, questions, checkpoints, gate, resolveQuestion } = useDraft();

  const open = useMemo(() => questions.filter((q) => q.status === 'UNRESOLVED'), [questions]);
  const excerptsByQuestion = useMemo(
    () => new Map(questions.map((q) => [q.id, excerptsForQuestion(q)] as const)),
    [questions],
  );
  // Highlight the words behind the questions that still need an answer.
  const segments = useMemo(
    () => highlightSegments(state.text, open.flatMap((q) => excerptsByQuestion.get(q.id) ?? [])),
    [state.text, open, excerptsByQuestion],
  );

  if (!state.draft || !state.source || !gate) return <Navigate to="/create" replace />;

  const total = questions.length;
  const resolvedCount = total - open.length;

  function handleSelectIssue(issue: PublishGateIssue) {
    if (issue.category === 'UNRESOLVED_QUESTIONS') {
      const target = open.find((q) => issue.message.endsWith(q.text)) ?? open[0];
      const el = target ? document.getElementById(`question-${target.id}`) : null;
      if (el) {
        el.scrollIntoView?.({ block: 'center' });
        el.querySelector<HTMLElement>('button, input')?.focus();
        return;
      }
    }
    navigate('/create/edit');
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-3 text-3xl font-extrabold text-inkCharcoal">Review your draft</h1>
      <CompilerSourceBadge source={state.source} fallbackReason={state.fallbackReason} className="mb-4" />
      <p className="mb-4 text-lg text-inkCharcoal">
        {checkpoints.length} checkpoint{checkpoints.length === 1 ? '' : 's'} found. Nothing is guessed for you: where
        your directions are unclear, you decide.
      </p>
      {state.aiDroppedItems && state.aiDroppedItems > 0 ? (
        <p className="mb-4 text-base text-inkCharcoal" data-testid="ai-dropped-note">
          {state.aiDroppedItems} AI suggestion{state.aiDroppedItems === 1 ? ' was' : 's were'} left out because{' '}
          {state.aiDroppedItems === 1 ? 'it' : 'they'} could not be matched to your own words. Check that every step you
          expect is listed.
        </p>
      ) : null}

      <section aria-labelledby="original-heading" className="mb-6">
        <h2 id="original-heading" className="mb-2 text-xl font-bold text-inkCharcoal">
          Your directions
        </h2>
        <p
          data-testid="original-text"
          className="m-0 whitespace-pre-wrap break-words rounded-lg border-2 border-inkCharcoal bg-paper p-4 text-lg leading-relaxed text-inkCharcoal"
        >
          {segments.map((s, i) =>
            s.highlighted ? (
              <mark key={i} className="rounded-sm bg-sunshine px-0.5 font-semibold text-inkCharcoal underline decoration-2 underline-offset-4">
                {s.text}
              </mark>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )}
        </p>
        {open.length > 0 ? (
          <p className="m-0 mt-2 text-sm text-inkCharcoal">Underlined, highlighted words are the parts we need you to clarify.</p>
        ) : null}
      </section>

      <section aria-labelledby="questions-heading" className="mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="questions-heading" className="m-0 text-xl font-bold text-inkCharcoal">
            Questions for you
          </h2>
          <p data-testid="progress" className="m-0 rounded-full border-2 border-inkCharcoal bg-warmCream px-3 py-1 text-base font-semibold text-inkCharcoal">
            {resolvedCount} of {total} resolved
          </p>
        </div>
        {total === 0 ? (
          <p className="m-0 rounded-lg border-2 border-inkCharcoal bg-leafGreen-tint p-4 text-lg text-inkCharcoal">
            <span aria-hidden="true">✓ </span>No questions. Your directions were clear enough to turn into checkpoints.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-4 p-0">
            {questions.map((q) => (
              <li key={q.id} id={`question-${q.id}`} className="flex flex-col gap-2">
                <ClarificationQuestionCard
                  question={q}
                  excerpts={excerptsByQuestion.get(q.id) ?? []}
                  onResolve={resolveQuestion}
                />
              </li>
            ))}
          </ul>
        )}
        {open.length > 0 ? (
          <p className="m-0 mt-3 flex items-center gap-2 text-base text-inkCharcoal">
            <GhostCheckpoint variant="uncertain" size={40} label={`${open.length} unresolved`} />
          </p>
        ) : null}
      </section>

      {checkpoints.length > 0 ? <GeoContextPanel /> : null}

      <ValidationGatePanel gate={gate} onSelectIssue={handleSelectIssue} className="mb-6" />

      <div className="flex flex-wrap items-center gap-4">
        <Button size="lg" onClick={() => navigate('/create/edit')}>
          Continue to checkpoints
        </Button>
        <Link to="/create" className="inline-flex min-h-[44px] items-center font-semibold text-inkCharcoal underline underline-offset-4">
          Back to your directions
        </Link>
      </div>
    </div>
  );
}
