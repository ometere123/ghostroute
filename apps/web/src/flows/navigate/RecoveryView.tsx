// Recovery view (Requirements 11.1-11.3). Shown while the traveler is UNCERTAIN.
//
// It shows ONLY the author's recovery text for the checkpoint, or the fixed fallback message. Nothing here
// suggests a direction. The confirm action ("I found it") and BACK action ("Go back") stay available.
import { getRecoveryText, RECOVERY_FALLBACK_MESSAGE } from '@ghostroute/core';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { Button } from '../../components/ui';

export interface RecoveryViewProps {
  checkpoint: { recoveryInstructions?: string | undefined };
  /** CONFIRM action: the traveler found the landmark. */
  onConfirm: () => void;
  /** BACK action: return to the checkpoint. */
  onBack: () => void;
  /** Optional shortcut to the report modal. */
  onReport?: () => void;
  disabled?: boolean;
}

export function RecoveryView({ checkpoint, onConfirm, onBack, onReport, disabled = false }: RecoveryViewProps) {
  const text = getRecoveryText(
    checkpoint.recoveryInstructions === undefined ? {} : { recoveryInstructions: checkpoint.recoveryInstructions },
  );
  const hasAuthorText = text !== RECOVERY_FALLBACK_MESSAGE;
  return (
    <section
      aria-labelledby="recovery-heading"
      data-testid="recovery-view"
      className="rounded-lg border-2 border-inkCharcoal bg-ghostPurple-tint p-4 text-inkCharcoal"
    >
      <GhostCheckpoint variant="uncertain" />
      <h2 id="recovery-heading" className="mt-3 font-display text-2xl font-bold">
        Can&apos;t find the landmark?
      </h2>
      {hasAuthorText ? <p className="mt-1 text-lg">This is what the author wrote for this step.</p> : null}
      <p
        data-testid="recovery-text"
        className="mt-3 whitespace-pre-wrap break-words rounded-md border-2 border-inkCharcoal bg-paper p-3 text-lg"
      >
        {text}
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <Button size="lg" fullWidth onClick={onConfirm} disabled={disabled}>
          I found it
        </Button>
        <Button size="lg" variant="secondary" fullWidth onClick={onBack} disabled={disabled}>
          Go back
        </Button>
      </div>
      {onReport ? (
        <div className="mt-3">
          <Button variant="ghost" className="min-h-[44px]" onClick={onReport}>
            Report a problem with this step
          </Button>
        </div>
      ) : null}
    </section>
  );
}
