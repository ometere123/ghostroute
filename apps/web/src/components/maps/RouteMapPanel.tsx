// Map view switch: Adventure | Geographic | Hybrid (Requirement 23.2, 23.3, 23.7).
// Purely presentational. Every journey value comes from props; the only state
// kept here is the chosen view (local state plus sessionStorage) and whether the
// geographic map failed. Nothing here can change journey progress.
import type { Checkpoint, RoutedPath } from '@ghostroute/core';
import { useCallback, useState, type ReactNode } from 'react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { AdventureMap } from '../illustrated/AdventureMap';
import { GhostCheckpoint } from '../illustrated/GhostCheckpoint';
import { GeographicMap } from './GeographicMap';
import { hasRelevantAnchor } from './geoMapModel';
import type { GeoUnavailableReason, MapView, RouteMapNodeStatus } from './types';

export type { RouteMapNodeStatus } from './types';
import { hasWebGL } from './webgl';

export interface RouteMapPanelProps {
  routeId: string;
  checkpoints: Checkpoint[];
  statuses: RouteMapNodeStatus[];
  currentIndex: number;
  hideFuture?: boolean;
  currentFix?: { lat: number; lng: number; accuracyM: number } | null;
  selectedIndex?: number;
  mode?: 'author' | 'traveler';
  /** Author-saved provider path. Drawn only when valid and not stale. */
  routedPath?: RoutedPath | null;
}

export const FALLBACK_MESSAGES: Record<GeoUnavailableReason, string> = {
  offline: "You're offline, so the real map is taking a nap. The adventure map works without a connection.",
  'load-error': "The real map couldn't load right now, so here is the adventure map instead.",
  'style-error': "The real map couldn't load its map pictures, so here is the adventure map instead.",
  'no-webgl': "This device can't draw the real map, so here is the adventure map instead.",
};

export const NO_ANCHOR_MESSAGE =
  'Geographic and Hybrid views need at least one checkpoint with a real-world location. Only the adventure map is available.';

const VIEWS: ReadonlyArray<{ id: MapView; label: string; icon: ReactNode }> = [
  {
    id: 'adventure',
    label: 'Adventure',
    icon: <path d="M4 18 C8 8 12 16 16 6 M15 5 l3 1 -1 3" fill="none" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />,
  },
  {
    id: 'geographic',
    label: 'Geographic',
    icon: (
      <>
        <circle cx={11} cy={11} r={7.5} fill="none" strokeWidth={2} />
        <path d="M3.5 11 H18.5 M11 3.5 C7 8 7 14 11 18.5 C15 14 15 8 11 3.5" fill="none" strokeWidth={1.6} />
      </>
    ),
  },
  {
    id: 'hybrid',
    label: 'Hybrid',
    icon: (
      <>
        <rect x={3} y={4} width={7} height={14} rx={1.5} fill="none" strokeWidth={2} />
        <rect x={12} y={4} width={7} height={14} rx={1.5} fill="none" strokeWidth={2} />
      </>
    ),
  },
];

const storageKey = (routeId: string) => `ghostroute.mapView.${routeId}`;

function readStoredView(routeId: string): MapView | null {
  try {
    const v = window.sessionStorage.getItem(storageKey(routeId));
    return v === 'adventure' || v === 'geographic' || v === 'hybrid' ? v : null;
  } catch {
    return null;
  }
}

function storeView(routeId: string, view: MapView): void {
  try {
    window.sessionStorage.setItem(storageKey(routeId), view);
  } catch {
    // Storage may be unavailable (private mode). The choice then lasts for this render tree only.
  }
}

export function RouteMapPanel({
  routeId,
  checkpoints,
  statuses,
  currentIndex,
  hideFuture = false,
  currentFix = null,
  selectedIndex,
  mode = 'traveler',
  routedPath = null,
}: RouteMapPanelProps) {
  const online = useOnlineStatus();
  const [webgl] = useState(hasWebGL);
  const [chosen, setChosen] = useState<MapView | null>(() => readStoredView(routeId));
  const [failure, setFailure] = useState<Exclude<GeoUnavailableReason, 'offline'> | null>(null);
  const onUnavailable = useCallback((reason: Exclude<GeoUnavailableReason, 'offline'>) => setFailure(reason), []);

  const anchors = hasRelevantAnchor({ checkpoints, currentIndex, hideFuture, mode });
  const blocker: GeoUnavailableReason | null = !webgl ? 'no-webgl' : failure ?? (online ? null : 'offline');
  const intended: MapView = !anchors ? 'adventure' : chosen ?? (blocker ? 'adventure' : 'hybrid');
  const view: MapView = intended !== 'adventure' && blocker ? 'adventure' : intended;
  // Show the ghost note when the traveler wanted a real map but it can't be shown.
  const fallbackReason = anchors && blocker && (chosen ?? 'hybrid') !== 'adventure' ? blocker : null;

  const choose = (v: MapView) => {
    setChosen(v);
    storeView(routeId, v);
  };

  const adventure = (
    <AdventureMap
      routeId={routeId}
      checkpoints={checkpoints}
      statuses={statuses}
      currentIndex={currentIndex}
      hideFuture={mode !== 'author' && hideFuture}
    />
  );
  const geographic = (heightClass: string) => (
    <GeographicMap
      checkpoints={checkpoints}
      statuses={statuses}
      currentIndex={currentIndex}
      hideFuture={hideFuture}
      mode={mode}
      selectedIndex={selectedIndex}
      routedPath={routedPath}
      currentFix={currentFix}
      onUnavailable={onUnavailable}
      heightClass={heightClass}
    />
  );

  const noteId = `map-view-note-${routeId}`;

  return (
    <section className="space-y-3" data-testid="route-map-panel" data-view={view} aria-label="Route map">
      <div role="group" aria-label="Map view" className="flex w-full gap-1 rounded-full border-[3px] border-inkCharcoal bg-paper p-1 shadow-sticker-sm">
        {VIEWS.map((v) => {
          const disabled = v.id !== 'adventure' && !anchors;
          const pressed = view === v.id;
          return (
            <button
              key={v.id}
              type="button"
              aria-pressed={pressed}
              disabled={disabled}
              aria-describedby={disabled ? noteId : undefined}
              onClick={() => choose(v.id)}
              data-view-option={v.id}
              className={
                'flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full border-2 px-1 text-sm font-bold leading-tight text-inkCharcoal sm:min-h-[48px] sm:flex-row sm:gap-1.5 sm:px-3 sm:text-base ' +
                'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-inkCharcoal ' +
                (pressed ? 'border-inkCharcoal bg-tangerine shadow-sticker-sm ' : 'border-transparent ') +
                (disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-sunshine-tint')
              }
            >
              <svg viewBox="0 0 22 22" width={22} height={22} aria-hidden="true" className="shrink-0 stroke-inkCharcoal">
                {v.icon}
              </svg>
              <span>{v.label}</span>
            </button>
          );
        })}
      </div>

      {!anchors ? (
        <p id={noteId} className="m-0 rounded-md border-2 border-dashed border-inkCharcoal-muted bg-warmCream p-2 text-sm text-inkCharcoal" data-testid="no-anchor-note">
          {NO_ANCHOR_MESSAGE}
        </p>
      ) : null}

      {fallbackReason ? (
        <div role="status" className="flex items-center gap-3 rounded-2xl border-2 border-ghostPurple-ink bg-ghostPurple-tint p-3 shadow-sticker-sm" data-testid="map-fallback">
          <GhostCheckpoint variant="stale" label="Real map unavailable" showLabel={false} size={44} />
          <p className="m-0 text-base text-inkCharcoal">{FALLBACK_MESSAGES[fallbackReason]}</p>
        </div>
      ) : null}

      {view === 'adventure' ? adventure : null}
      {view === 'geographic' ? geographic('h-80 md:h-[28rem]') : null}
      {view === 'hybrid' ? (
        <div className="grid gap-3 md:grid-cols-[3fr_2fr]" data-testid="hybrid-layout">
          <div className="min-w-0">
            <p className="m-0 mb-1 text-sm font-bold text-inkCharcoal" data-testid="hybrid-caption-adventure">
              Adventure map: checkpoint order only
            </p>
            {adventure}
          </div>
          <div className="min-w-0">
            <p className="m-0 mb-1 text-sm font-bold text-inkCharcoal" data-testid="hybrid-caption-geographic">
              Real map: straight-line view
            </p>
            {geographic('h-56 md:h-full md:min-h-[18rem]')}
          </div>
        </div>
      ) : null}
    </section>
  );
}
