// Saved route path in the checkpoint editor (geo-discovery 9.2; Requirements 8.4 to 8.7).
//
// Shown only when the draft holds a routedPath. It is "current" only while its computedFor hash matches the
// anchored checkpoints (coordinates and order). After any anchor or order edit it is stale: a badge and a
// "Recalculate route" button appear. If recalculation fails, the saved geometry is cleared, so maps show only
// the dashed "not roads" connectors. A stale path is never presented as current and never published.
import { useState } from 'react';
import { geoFailureMessage, geoRoute, type GeoResult } from '../../api/geoClient';
import { ROUTED_PATH_LABEL } from '../../components/maps/geoMapModel';
import { Badge, Button, Card } from '../../components/ui';
import { toSavedRoutedPath, useDraft } from '../../store/draftStore';
import type { GeoRouteResponse } from '@ghostroute/core';

export const STALE_BADGE_TEXT = 'Route path out of date';
export const STALE_EXPLANATION =
  'You changed a GPS point or the order of checkpoints. The saved path no longer matches, so it is not shown or published.';
export const RECALCULATE_LABEL = 'Recalculate route';
export const NEED_TWO_ANCHORS_MESSAGE = 'Add GPS points to at least two checkpoints to recalculate the route path.';
export const RECALC_FAILED_PREFIX = 'Could not recalculate the route path.';
export const RECALC_CLEARED_NOTE = 'The old path was removed. Maps show dashed lines that are not roads.';
export const RECALC_NO_ROUTE_MESSAGE = 'The provider found no route between these points.';

export type GeoRouteCall = (input: {
  mode: 'walk' | 'drive';
  waypoints: Array<{ lat: number; lng: number }>;
}) => Promise<GeoResult<GeoRouteResponse>>;

export interface RoutedPathPanelProps {
  /** Injectable for tests. Defaults to the Geo_Proxy client. */
  route?: GeoRouteCall;
}

export function RoutedPathPanel({ route = geoRoute }: RoutedPathPanelProps) {
  const draft = useDraft();
  const { state, routedPathStale } = draft;
  const saved = state.routedPath;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!saved) {
    // A failed recalculation clears the path. Keep telling the author why.
    return message ? (
      <p role="alert" className="mb-4 font-semibold text-coral-ink" data-testid="routed-path-message">
        {message}
      </p>
    ) : null;
  }

  // Only anchored checkpoints are sent, in draft order. Nothing here reads the device position.
  const waypoints = draft.checkpoints.flatMap((c) => (c.anchor ? [{ lat: c.anchor.lat, lng: c.anchor.lng }] : []));
  const canRecalculate = waypoints.length >= 2;

  const clearWith = (why: string) => {
    draft.setRoutedPath(null);
    setMessage(`${why} ${RECALC_CLEARED_NOTE}`);
  };

  const recalculate = async () => {
    if (busy || !canRecalculate) return;
    setBusy(true);
    setMessage(null);
    const before = draft.serialize();
    try {
      const result = await route({ mode: saved.mode, waypoints });
      if (result.state !== 'ok') return clearWith(`${RECALC_FAILED_PREFIX} ${geoFailureMessage(result.state)}`);
      if (!('route' in result.data) || result.data.route === null) return clearWith(RECALC_NO_ROUTE_MESSAGE);
      // The anchors may have changed while the request ran. Hash what was actually sent.
      draft.setRoutedPath(toSavedRoutedPath(result.data.route, { ...state, routedPath: saved, draft: before.draft }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card tone="cream" className="mb-4 flex flex-col gap-2" data-testid="routed-path-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl font-bold">Saved route path</h2>
        {routedPathStale ? (
          <Badge status="stale" data-testid="routed-path-stale">
            {STALE_BADGE_TEXT}
          </Badge>
        ) : null}
      </div>
      {routedPathStale ? (
        <>
          <p className="m-0 text-base" data-testid="routed-path-stale-text">
            {STALE_EXPLANATION}
          </p>
          {!canRecalculate ? <p className="m-0 text-base">{NEED_TWO_ANCHORS_MESSAGE}</p> : null}
          <div>
            <Button variant="secondary" disabled={!canRecalculate} loading={busy} onClick={() => void recalculate()}>
              {RECALCULATE_LABEL}
            </Button>
          </div>
        </>
      ) : (
        <p className="m-0 text-base" data-testid="routed-path-current">
          {ROUTED_PATH_LABEL}
        </p>
      )}
      {message ? (
        <p role="alert" className="m-0 font-semibold text-coral-ink" data-testid="routed-path-message">
          {message}
        </p>
      ) : null}
    </Card>
  );
}
