// <ValidationGatePanel gate onSelectIssue? />
// Top-of-screen summary of everything that blocks publishing, from core `evaluatePublishGate`.
// Every blocking category is listed with a plain-language label and its issues. When `onSelectIssue` is
// given, each issue is a button so the author can jump to the checkpoint or question. The panel is a
// polite live region, so changes (an issue fixed, a category cleared) are announced.
// The props are shared with the checkpoint editor (task 26): keep `{ gate, onSelectIssue? }` stable.
import type { PublishBlockingCategory, PublishGateIssue, PublishGateResult } from '@ghostroute/core';

export interface ValidationGatePanelProps {
  gate: PublishGateResult;
  onSelectIssue?: (issue: PublishGateIssue) => void;
  className?: string;
}

export const CATEGORY_HEADINGS: Record<PublishBlockingCategory, string> = {
  UNRESOLVED_QUESTIONS: 'Unanswered questions',
  TOO_FEW_CHECKPOINTS: 'Too few checkpoints',
  MISSING_INSTRUCTIONS: 'Checkpoints without an instruction',
  MISSING_LANDMARK_CUES: 'Checkpoints without a landmark cue',
  GRAPH_INVALID: 'Route order problems',
};

const CATEGORY_HELP: Record<PublishBlockingCategory, string> = {
  UNRESOLVED_QUESTIONS: 'Answer each question in your own words.',
  TOO_FEW_CHECKPOINTS: 'A route needs at least 2 checkpoints.',
  MISSING_INSTRUCTIONS: 'Tell the traveler what to do at each checkpoint.',
  MISSING_LANDMARK_CUES: 'Add at least one thing the traveler can look for.',
  GRAPH_INVALID: 'Check that the checkpoints run in one line from start to end.',
};

function issueTarget(issue: PublishGateIssue): string {
  if (issue.checkpointIndex === null) return 'Whole route';
  return `Checkpoint ${issue.checkpointIndex + 1}`;
}

export function ValidationGatePanel({ gate, onSelectIssue, className = '' }: ValidationGatePanelProps) {
  if (gate.canPublish) {
    return (
      <section
        role="status"
        aria-live="polite"
        data-testid="validation-gate"
        data-can-publish="true"
        className={`rounded-lg border-2 border-inkCharcoal bg-leafGreen-tint p-4 text-inkCharcoal shadow-sticker-sm ${className}`}
      >
        <h2 className="m-0 flex items-center gap-2 text-xl font-extrabold">
          <span aria-hidden="true">✓</span> Ready to publish
        </h2>
        <p className="m-0 mt-1 text-base">Every question is answered and every checkpoint is complete.</p>
      </section>
    );
  }

  return (
    <section
      role="status"
      aria-live="polite"
      aria-labelledby="gate-heading"
      data-testid="validation-gate"
      data-can-publish="false"
      className={`rounded-lg border-2 border-inkCharcoal bg-coral-tint p-4 text-inkCharcoal shadow-sticker-sm ${className}`}
    >
      <h2 id="gate-heading" className="m-0 flex items-center gap-2 text-xl font-extrabold">
        <span aria-hidden="true">⚠</span> Not ready to publish yet
      </h2>
      <p className="m-0 mt-1 text-base">{gate.summary}</p>
      <ul className="m-0 mt-3 flex list-none flex-col gap-3 p-0">
        {gate.blockingCategories.map((category) => {
          const issues = gate.issues.filter((i) => i.category === category);
          return (
            <li key={category} data-category={category} className="rounded-md border-2 border-inkCharcoal bg-paper p-3">
              <h3 className="m-0 text-base font-bold">
                {CATEGORY_HEADINGS[category]} ({issues.length})
              </h3>
              <p className="m-0 text-sm">{CATEGORY_HELP[category]}</p>
              <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                {issues.map((issue, n) => (
                  <li key={`${issue.checkpointIndex ?? 'route'}-${n}`}>
                    {onSelectIssue ? (
                      <button
                        type="button"
                        onClick={() => onSelectIssue(issue)}
                        className="min-h-[44px] w-full rounded-md border-2 border-transparent px-2 py-1 text-left text-base text-inkCharcoal underline underline-offset-4 hover:bg-sunshine-tint focus-visible:outline-none focus-visible:shadow-focus"
                      >
                        <span className="font-semibold">{issueTarget(issue)}:</span> {issue.message}
                      </button>
                    ) : (
                      <span className="block px-2 py-1 text-base">
                        <span className="font-semibold">{issueTarget(issue)}:</span> {issue.message}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
