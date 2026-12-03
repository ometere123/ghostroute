// One checkpoint in the editor list (Requirements 4.1, 4.2, 4.3, 4.4, 5.1, 5.2).
//
// Presentational: every change is reported through props, and the screen routes it to the draft store
// (which uses the core checkpoint ops). Field ids are exported helpers so the screen can focus the field
// an issue points at.
import {
  MAX_CUES_PER_CHECKPOINT,
  MAX_DESCRIPTION_LENGTH,
  MAX_INSTRUCTION_LENGTH,
  type CheckpointCandidate,
  type PublishGateIssue,
} from '@ghostroute/core';
import { Badge, Button, Card, Input, Textarea } from '../../components/ui';
import { AnchorEditor } from './AnchorEditor';

export const instructionFieldId = (checkpointId: string): string => `cp-${checkpointId}-instruction`;
export const cueFieldId = (checkpointId: string, cueId: string): string => `cp-${checkpointId}-cue-${cueId}`;
export const addCueButtonId = (checkpointId: string): string => `cp-${checkpointId}-add-cue`;
export const recoveryFieldId = (checkpointId: string): string => `cp-${checkpointId}-recovery`;
export const checkpointCardId = (checkpointId: string): string => `cp-${checkpointId}`;

export const REMOVE_DISABLED_REASON = 'A route needs at least 2 checkpoints, so this one cannot be removed.';
export const LAST_CUE_REASON = 'Each checkpoint needs at least one landmark cue.';
export const BLANK_CUE_MESSAGE = 'Describe this landmark, or remove the cue.';

export interface CheckpointItemProps {
  checkpoint: CheckpointCandidate;
  index: number;
  total: number;
  /** Gate issues for this checkpoint (checkpointIndex === index). */
  issues: readonly PublishGateIssue[];
  /** The author's own words this checkpoint was compiled from, when known. */
  sourceExcerpt?: string | undefined;
  canRemove: boolean;
  onChange(patch: Partial<Omit<CheckpointCandidate, 'id'>>): void;
  onAddCue(): void;
  onMoveUp(): void;
  onMoveDown(): void;
  onInsertAfter(): void;
  onRemove(): void;
}

export function CheckpointItem({
  checkpoint,
  index,
  total,
  issues,
  sourceExcerpt,
  canRemove,
  onChange,
  onAddCue,
  onMoveUp,
  onMoveDown,
  onInsertAfter,
  onRemove,
}: CheckpointItemProps) {
  const { id, instruction, landmarkCues, recoveryInstructions, anchor } = checkpoint;
  const instructionIssue = issues.find((i) => i.category === 'MISSING_INSTRUCTIONS');
  const cueIssue = issues.find((i) => i.category === 'MISSING_LANDMARK_CUES');
  const otherIssues = issues.filter(
    (i) => i.category !== 'MISSING_INSTRUCTIONS' && i.category !== 'MISSING_LANDMARK_CUES',
  );
  const cuesErrorId = `cp-${id}-cues-error`;
  const removeReasonId = `cp-${id}-remove-reason`;
  const number = index + 1;

  const updateCue = (cueId: string, description: string) =>
    onChange({ landmarkCues: landmarkCues.map((c) => (c.id === cueId ? { ...c, description } : c)) });
  const removeCue = (cueId: string) => onChange({ landmarkCues: landmarkCues.filter((c) => c.id !== cueId) });

  return (
    <Card
      id={checkpointCardId(id)}
      tone="paper"
      tabIndex={-1}
      aria-labelledby={`cp-${id}-title`}
      className="flex flex-col gap-4 focus:outline-none focus-visible:shadow-focus"
      data-testid={`checkpoint-item-${index}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-inkCharcoal bg-oceanBlue font-display text-lg font-bold text-inkCharcoal"
        >
          {number}
        </span>
        <h3 id={`cp-${id}-title`} className="font-display text-xl font-bold">
          Checkpoint {number} of {total}
        </h3>
        {issues.length > 0 ? <Badge status="blocked">Needs attention</Badge> : <Badge status="confirmed">Complete</Badge>}
      </div>

      {sourceExcerpt ? (
        <blockquote className="rounded-md border-2 border-dashed border-inkCharcoal bg-sunshine-tint px-3 py-2 text-base">
          <span className="block text-sm font-semibold">From your directions</span>
          “{sourceExcerpt}”
        </blockquote>
      ) : null}

      <Textarea
        id={instructionFieldId(id)}
        label="What should the traveler do here?"
        description="Required. Write it the way you would say it."
        value={instruction}
        maxLength={MAX_INSTRUCTION_LENGTH}
        onChange={(e) => onChange({ instruction: e.target.value })}
        error={instructionIssue ? 'Add an instruction for this checkpoint.' : undefined}
        className="min-h-[5rem]"
      />

      <fieldset
        className="flex flex-col gap-2 rounded-md border-2 border-inkCharcoal p-3"
        aria-describedby={cueIssue ? cuesErrorId : undefined}
      >
        <legend className="px-1 font-display text-base font-semibold">Landmark cues (at least 1)</legend>
        <p className="text-sm text-inkCharcoal-muted">What the traveler should see to know they are in the right place.</p>
        {landmarkCues.map((cue, ci) => {
          const blank = cue.description.trim().length === 0;
          const onlyOne = landmarkCues.length <= 1;
          return (
            <div key={cue.id} className="flex flex-wrap items-start gap-2">
              <Input
                id={cueFieldId(id, cue.id)}
                label={`Landmark cue ${ci + 1}`}
                value={cue.description}
                maxLength={MAX_DESCRIPTION_LENGTH}
                onChange={(e) => updateCue(cue.id, e.target.value)}
                error={blank ? BLANK_CUE_MESSAGE : undefined}
                wrapperClassName="min-w-0 flex-1 basis-48"
              />
              <Button
                variant="ghost"
                aria-label={`Remove: landmark cue ${ci + 1} of checkpoint ${number}`}
                disabled={onlyOne}
                title={onlyOne ? LAST_CUE_REASON : undefined}
                onClick={() => removeCue(cue.id)}
                className="mt-7"
              >
                Remove
              </Button>
            </div>
          );
        })}
        {cueIssue ? (
          <p id={cuesErrorId} role="alert" className="text-sm font-semibold text-coral-ink">
            <span aria-hidden="true">⚠ </span>
            Add at least one landmark cue for this checkpoint.
          </p>
        ) : null}
        <div>
          <Button
            id={addCueButtonId(id)}
            variant="secondary"
            aria-describedby={cueIssue ? cuesErrorId : undefined}
            disabled={landmarkCues.length >= MAX_CUES_PER_CHECKPOINT}
            onClick={onAddCue}
          >
            Add a landmark cue
          </Button>
        </div>
      </fieldset>

      <Textarea
        id={recoveryFieldId(id)}
        label="If the traveler cannot find it (optional)"
        description="Only what you know. Never guess. Leave it empty if you are not sure, and travelers will be told you did not provide recovery instructions."
        value={recoveryInstructions ?? ''}
        maxLength={MAX_INSTRUCTION_LENGTH}
        onChange={(e) => onChange({ recoveryInstructions: e.target.value })}
        className="min-h-[4rem]"
      />

      <AnchorEditor
        checkpointId={id}
        number={number}
        role={index === 0 ? 'start' : index === total - 1 ? 'destination' : 'middle'}
        anchor={anchor}
        onChange={(next) => onChange({ anchor: next })}
      />

      {otherIssues.length > 0 ? (
        <ul className="list-disc pl-5 text-sm font-semibold text-coral-ink">
          {otherIssues.map((i, n) => (
            <li key={n}>{i.message}</li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label={`Actions for checkpoint ${number}`}>
        <Button variant="secondary" disabled={index === 0} onClick={onMoveUp} aria-label={`Move up: checkpoint ${number}`}>
          Move up
        </Button>
        <Button
          variant="secondary"
          disabled={index === total - 1}
          onClick={onMoveDown}
          aria-label={`Move down: checkpoint ${number}`}
        >
          Move down
        </Button>
        <Button variant="secondary" onClick={onInsertAfter} aria-label={`Insert after: checkpoint ${number}`}>
          Insert after
        </Button>
        <Button
          variant="danger"
          disabled={!canRemove}
          aria-describedby={!canRemove ? removeReasonId : undefined}
          aria-label={`Remove: checkpoint ${number}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
      {!canRemove ? (
        <p id={removeReasonId} className="text-sm text-inkCharcoal-muted">
          {REMOVE_DISABLED_REASON}
        </p>
      ) : null}
    </Card>
  );
}
