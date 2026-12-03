// Progress display (Requirement 10.4): confirmed checkpoints out of the total, e.g. "2 of 5 confirmed".

/** The text shown to the traveler. Used by ProgressIndicator, so tests of it cover the real display. */
export function formatProgress(confirmed: number, total: number): string {
  return `${confirmed} of ${total} confirmed`;
}

export interface ProgressIndicatorProps {
  confirmed: number;
  total: number;
}

export function ProgressIndicator({ confirmed, total }: ProgressIndicatorProps) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((confirmed / total) * 100))) : 0;
  return (
    <div data-testid="journey-progress">
      <p className="text-lg font-bold text-inkCharcoal" data-testid="progress-text">
        {formatProgress(confirmed, total)}
      </p>
      <div
        role="progressbar"
        aria-label="Checkpoints confirmed"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={confirmed}
        aria-valuetext={formatProgress(confirmed, total)}
        className="mt-1 h-3 w-full overflow-hidden rounded-full border-2 border-inkCharcoal bg-paper"
      >
        <div className="h-full bg-leafGreen" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
