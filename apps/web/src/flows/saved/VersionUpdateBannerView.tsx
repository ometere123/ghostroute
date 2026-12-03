// Presentational "new version ready" banner (task 30, Requirement 8.5). Non-blocking: it sits in the page flow,
// never covers the journey, and only reloads when the traveler presses Reload.
import { Button } from '../../components/ui';

export const UPDATE_MESSAGE = 'A new version of GhostRoute is ready — ';

export interface VersionUpdateBannerViewProps {
  onReload(): void;
  onDismiss(): void;
}

export function VersionUpdateBannerView({ onReload, onDismiss }: VersionUpdateBannerViewProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="version-update-banner"
      className="flex flex-wrap items-center justify-center gap-3 border-b-[3px] border-inkCharcoal bg-sunshine px-4 py-2 text-base font-semibold text-inkCharcoal"
    >
      <span>{UPDATE_MESSAGE}</span>
      <Button variant="secondary" onClick={onReload}>
        Reload
      </Button>
      <Button variant="ghost" onClick={onDismiss}>
        Not now
      </Button>
    </div>
  );
}
