// Checkpoint editor (Requirements 4.1 to 4.5, 5.1 to 5.4). Route: /create/edit, inside <DraftProvider>.
//
// Every edit goes through the draft store, which applies the core checkpoint ops. Publishing is gated by
// core `evaluatePublishGate` (plus one editor-only rule: a landmark cue may not be blank).
import { MAX_CHECKPOINTS, MAX_NAME_LENGTH, type PublishGateIssue } from '@ghostroute/core';
import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { AdventureMap, type MapCheckpointStatus } from '../../components/illustrated/AdventureMap';
import { Button, Card, Dialog, Input } from '../../components/ui';
import { useDraft } from '../../store/draftStore';
import { ValidationGatePanel } from '../create/ValidationGatePanel';
import { RoutedPathPanel } from './RoutedPathPanel';
import {
  CheckpointItem,
  addCueButtonId,
  checkpointCardId,
  cueFieldId,
  instructionFieldId,
} from './CheckpointItem';

export const PUBLISH_BLOCKED_PREFIX = 'Publishing is blocked:';
const BLANK_CUE_REASON = 'a landmark cue is empty';

/** The sentence of the author's own directions that mentions this text, if there is one. */
function findExcerpt(directions: string, needle: string | undefined): string | undefined {
  const wanted = needle?.trim().toLowerCase();
  if (!wanted) return undefined;
  const sentences = directions.split(/(?<=[.!?])\s+|\n+/);
  const hit = sentences.find((s) => s.toLowerCase().includes(wanted));
  return hit?.trim() || undefined;
}

function focusById(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView?.({ block: 'center' });
  el.focus();
}

export function CheckpointEditorScreen() {
  const draft = useDraft();
  const navigate = useNavigate();
  const { state, checkpoints, questions, gate } = draft;
  const [pendingRemove, setPendingRemove] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const issuesByIndex = useMemo(() => {
    const map = new Map<number, PublishGateIssue[]>();
    for (const issue of gate?.issues ?? []) {
      if (issue.checkpointIndex === null) continue;
      map.set(issue.checkpointIndex, [...(map.get(issue.checkpointIndex) ?? []), issue]);
    }
    return map;
  }, [gate]);

  if (!state.draft || !gate) return <Navigate to="/create" replace />;

  const hasBlankCue = checkpoints.some((cp) => cp.landmarkCues.some((c) => c.description.trim().length === 0));
  const canPublish = gate.canPublish && !hasBlankCue;
  const reason = gate.canPublish ? BLANK_CUE_REASON : gate.summary;
  const canRemove = checkpoints.length > 2;

  const report = (result: { ok: boolean; message?: string }) => setNotice(result.ok ? null : (result.message ?? null));

  const selectIssue = (issue: PublishGateIssue) => {
    if (issue.checkpointIndex === null) return;
    const cp = checkpoints[issue.checkpointIndex];
    if (!cp) return;
    if (issue.category === 'MISSING_INSTRUCTIONS') return focusById(instructionFieldId(cp.id));
    if (issue.category === 'MISSING_LANDMARK_CUES') {
      const blank = cp.landmarkCues[0];
      return focusById(blank ? cueFieldId(cp.id, blank.id) : addCueButtonId(cp.id));
    }
    focusById(checkpointCardId(cp.id));
  };

  /** Questions that point at this checkpoint or one of its cues. */
  const questionsFor = (index: number) => {
    const cp = checkpoints[index];
    if (!cp) return [];
    const cueIds = new Set(cp.landmarkCues.map((c) => c.id));
    return questions.filter((q) => q.targetId === cp.id || cueIds.has(q.targetId));
  };

  const requestRemove = (index: number) => {
    if (questionsFor(index).length > 0) setPendingRemove(index);
    else report(draft.removeCheckpoint(index));
  };

  const confirmRemove = () => {
    if (pendingRemove !== null) report(draft.removeCheckpoint(pendingRemove));
    setPendingRemove(null);
  };

  const statuses: MapCheckpointStatus[] = checkpoints.map((_, i) =>
    issuesByIndex.get(i)?.some((x) => x.category === 'MISSING_LANDMARK_CUES') ? 'uncertain' : 'pending',
  );
  const pendingQuestions = pendingRemove === null ? [] : questionsFor(pendingRemove);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <h1 className="mb-1 text-3xl font-extrabold text-inkCharcoal">Edit checkpoints</h1>
      <p className="mb-4 text-lg text-inkCharcoal">
        Check each step. Only what you write or confirm appears in the route.
      </p>

      <div className="mb-5">
        <ValidationGatePanel gate={gate} onSelectIssue={selectIssue} />
      </div>

      <Input
        label="Route name"
        description="Optional. Shown to travelers."
        value={state.routeName}
        maxLength={MAX_NAME_LENGTH}
        onChange={(e) => draft.setRouteName(e.target.value)}
        wrapperClassName="mb-6"
      />

      <RoutedPathPanel />

      {notice ? (
        <p role="alert" className="mb-4 font-semibold text-coral-ink">
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="Checkpoints" className="flex flex-col gap-4">
          <ol className="m-0 flex list-none flex-col gap-4 p-0">
            {checkpoints.map((cp, i) => (
              <li key={cp.id}>
                <CheckpointItem
                  checkpoint={cp}
                  index={i}
                  total={checkpoints.length}
                  issues={issuesByIndex.get(i) ?? []}
                  sourceExcerpt={findExcerpt(state.text, cp.landmarkCues[0]?.description)}
                  canRemove={canRemove}
                  onChange={(patch) => report(draft.updateCheckpoint(i, patch))}
                  onAddCue={() =>
                    report(
                      draft.updateCheckpoint(i, {
                        landmarkCues: [...cp.landmarkCues, { id: draft.newId(), description: '' }],
                      }),
                    )
                  }
                  onMoveUp={() => report(draft.moveCheckpointUp(i))}
                  onMoveDown={() => report(draft.moveCheckpointDown(i))}
                  onInsertAfter={() => report(draft.addCheckpoint(i + 1))}
                  onRemove={() => requestRemove(i)}
                />
              </li>
            ))}
          </ol>
          <div>
            <Button
              variant="secondary"
              size="lg"
              disabled={checkpoints.length >= MAX_CHECKPOINTS}
              onClick={() => report(draft.addCheckpoint())}
            >
              Add checkpoint at the end
            </Button>
          </div>
        </section>

        <aside aria-label="Route map preview" className="lg:sticky lg:top-4 lg:self-start">
          <Card tone="cream" className="flex flex-col gap-2">
            <h2 className="font-display text-xl font-bold">Your route so far</h2>
            <AdventureMap
              routeId="draft"
              checkpoints={checkpoints}
              statuses={statuses}
              {...(state.routeName ? { routeName: state.routeName } : {})}
            />
          </Card>
        </aside>
      </div>

      <div className="mt-8 flex flex-col gap-3 border-t-2 border-inkCharcoal pt-5">
        {!canPublish ? (
          <p id="publish-blocked-reason" className="text-base font-semibold text-inkCharcoal">
            {PUBLISH_BLOCKED_PREFIX} {reason}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Link
            to="/create/review"
            className="inline-flex min-h-touch items-center font-semibold text-inkCharcoal underline underline-offset-4"
          >
            Back to questions
          </Link>
          <Button
            size="lg"
            disabled={!canPublish}
            aria-describedby={!canPublish ? 'publish-blocked-reason' : undefined}
            onClick={() => navigate('/create/preview')}
          >
            Preview &amp; publish
          </Button>
        </div>
      </div>

      <Dialog
        open={pendingRemove !== null}
        onClose={() => setPendingRemove(null)}
        title="Remove this checkpoint?"
        description={
          pendingQuestions.length > 0
            ? `${pendingQuestions.length} clarification question${pendingQuestions.length === 1 ? ' is' : 's are'} about this checkpoint. If you remove it, the question${pendingQuestions.length === 1 ? '' : 's'} will stay open, will no longer point at a step, and will keep blocking publishing until answered.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingRemove(null)}>
              Keep it
            </Button>
            <Button variant="danger" onClick={confirmRemove}>
              Remove anyway
            </Button>
          </>
        }
      />
    </div>
  );
}
