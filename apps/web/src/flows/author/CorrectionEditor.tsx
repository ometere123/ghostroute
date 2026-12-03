// Correction editor (task 30, Requirement 14.1). The author edits a copy of the current version's
// checkpoints and publishes it as the next version. It reuses CheckpointItem and ValidationGatePanel from the
// route editor without changing them, and the same core checkpoint ops and publish gate.
//
// Only what the author writes ends up in the new version. Nothing is suggested or filled in.
import {
  MAX_CHECKPOINTS,
  addCheckpoint,
  evaluatePublishGate,
  moveCheckpointDown,
  moveCheckpointUp,
  removeCheckpoint,
  updateCheckpoint,
} from '@ghostroute/core';
import type { Checkpoint, EditorResult, PublishGateIssue } from '@ghostroute/core';
import { useMemo, useState } from 'react';
import { Button } from '../../components/ui';
import { ValidationGatePanel } from '../create/ValidationGatePanel';
import {
  CheckpointItem,
  addCueButtonId,
  checkpointCardId,
  cueFieldId,
  instructionFieldId,
} from '../editor/CheckpointItem';

export interface CorrectionEditorProps {
  /** Checkpoints of the version being corrected. Copied on first render. */
  initial: readonly Checkpoint[];
  /** Server said no, or something else the author should read. Shown above the buttons. */
  error?: string | null | undefined;
  /** Extra detail lines, such as the server's per-checkpoint messages. */
  errorDetails?: readonly string[] | undefined;
  /** Offered next to the error when the route changed on the server. */
  onReload?: (() => void) | undefined;
  publishing: boolean;
  onPublish(checkpoints: Checkpoint[]): void;
  onCancel(): void;
  newId?: () => string;
}

const defaultNewId = (): string => globalThis.crypto.randomUUID();

function focusById(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView?.({ block: 'center' });
  el.focus();
}

export function CorrectionEditor({
  initial,
  error,
  errorDetails,
  onReload,
  publishing,
  onPublish,
  onCancel,
  newId = defaultNewId,
}: CorrectionEditorProps) {
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>(() => initial.map((c) => ({ ...c })));
  const [notice, setNotice] = useState<string | null>(null);

  const gate = useMemo(
    () => evaluatePublishGate({ checkpoints, landmarks: [], clarificationQuestions: [] }),
    [checkpoints],
  );
  const issuesByIndex = useMemo(() => {
    const map = new Map<number, PublishGateIssue[]>();
    for (const issue of gate.issues) {
      if (issue.checkpointIndex === null) continue;
      map.set(issue.checkpointIndex, [...(map.get(issue.checkpointIndex) ?? []), issue]);
    }
    return map;
  }, [gate]);

  const apply = (result: EditorResult) => {
    setCheckpoints(result.checkpoints);
    setNotice(result.ok ? null : result.message);
  };

  const selectIssue = (issue: PublishGateIssue) => {
    if (issue.checkpointIndex === null) return;
    const cp = checkpoints[issue.checkpointIndex];
    if (!cp) return;
    if (issue.category === 'MISSING_INSTRUCTIONS') return focusById(instructionFieldId(cp.id));
    if (issue.category === 'MISSING_LANDMARK_CUES') {
      const cue = cp.landmarkCues.find((c) => c.description.trim().length === 0) ?? cp.landmarkCues[0];
      return focusById(cue ? cueFieldId(cp.id, cue.id) : addCueButtonId(cp.id));
    }
    focusById(checkpointCardId(cp.id));
  };

  const blank = (): Checkpoint => ({ id: newId(), instruction: '', landmarkCues: [] });

  return (
    <section aria-labelledby="correction-heading" data-testid="correction-editor">
      <h2 id="correction-heading" className="mb-1 font-display text-2xl font-bold">
        Publish a correction
      </h2>
      <p className="mb-4 text-lg">
        Change what travelers will see. Publishing creates a new version. Earlier versions are kept.
      </p>

      <div className="mb-5">
        <ValidationGatePanel gate={gate} onSelectIssue={selectIssue} />
      </div>

      {notice ? (
        <p role="alert" className="mb-3 font-semibold text-coral-ink">
          {notice}
        </p>
      ) : null}

      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {checkpoints.map((cp, i) => (
          <li key={cp.id}>
            <CheckpointItem
              checkpoint={cp}
              index={i}
              total={checkpoints.length}
              issues={issuesByIndex.get(i) ?? []}
              canRemove={checkpoints.length > 2}
              onChange={(patch) => apply(updateCheckpoint(checkpoints, i, patch))}
              onAddCue={() =>
                apply(
                  updateCheckpoint(checkpoints, i, {
                    landmarkCues: [...cp.landmarkCues, { id: newId(), description: '' }],
                  }),
                )
              }
              onMoveUp={() => apply(moveCheckpointUp(checkpoints, i))}
              onMoveDown={() => apply(moveCheckpointDown(checkpoints, i))}
              onInsertAfter={() => apply(addCheckpoint(checkpoints, blank(), i + 1))}
              onRemove={() => apply(removeCheckpoint(checkpoints, i))}
            />
          </li>
        ))}
      </ol>

      <div className="mt-4">
        <Button
          variant="secondary"
          size="lg"
          disabled={checkpoints.length >= MAX_CHECKPOINTS}
          onClick={() => apply(addCheckpoint(checkpoints, blank()))}
        >
          Add checkpoint at the end
        </Button>
      </div>

      <div className="mt-8 flex flex-col gap-3 border-t-2 border-inkCharcoal pt-5">
        {error ? (
          <div role="alert" data-testid="correction-error" className="font-semibold text-coral-ink">
            <p>{error}</p>
            {errorDetails && errorDetails.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-base">
                {errorDetails.map((d, n) => (
                  <li key={n}>{d}</li>
                ))}
              </ul>
            ) : null}
            {onReload ? (
              <Button variant="secondary" className="mt-2" onClick={onReload}>
                Reload
              </Button>
            ) : null}
          </div>
        ) : null}
        {!gate.canPublish ? (
          <p id="correction-blocked-reason" className="text-base font-semibold">
            Publishing is blocked: {gate.summary}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" size="lg" disabled={publishing} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="lg"
            loading={publishing}
            disabled={!gate.canPublish}
            aria-describedby={!gate.canPublish ? 'correction-blocked-reason' : undefined}
            onClick={() => onPublish(checkpoints)}
          >
            Publish correction
          </Button>
        </div>
      </div>
    </section>
  );
}
