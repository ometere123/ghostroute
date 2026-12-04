// Planning preview: the provider route for the CURRENT origin, destination and mode, drawn before conversion.
// Origin and destination markers, a solid line labelled as provider data, the map fitted to the route, provider
// distance and time, and attribution (all from GeographicMap). If the map cannot be shown (offline, no WebGL,
// style error) the text summary in the planner stays and a short note explains why.
import { MAX_ANCHOR_ACCURACY_M } from '@ghostroute/core';
import { useMemo, useState } from 'react';
import { GeographicMap } from '../../components/maps/GeographicMap';
import type { ShownRoutedPath } from '../../components/maps/geoMapModel';
import type { RouteMapNodeStatus } from '../../components/maps/types';
import type { PlannerPreview } from '../../components/RoutePlanner';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

export const PREVIEW_ROUTED_LABEL = 'Route from Geoapify';
export const PREVIEW_UNAVAILABLE_NOTE =
  'The map preview is not available here. The distance and time above still come from the provider, and nothing is drawn.';

const NO_STATUSES: RouteMapNodeStatus[] = [];

export function RoutePreviewMap({ preview, offline }: { preview: PlannerPreview | null; offline?: boolean }) {
  const online = useOnlineStatus();
  const [failedFor, setFailedFor] = useState<PlannerPreview | null>(null);
  const checkpoints = useMemo(() => {
    if (!preview) return [];
    const at = preview.route.computedAt;
    const anchor = (p: { lat: number; lng: number }) => ({
      lat: p.lat,
      lng: p.lng,
      accuracyM: MAX_ANCHOR_ACCURACY_M,
      capturedAt: at,
      source: 'provider' as const,
      provenance: 'provider' as const,
    });
    return [
      { id: 'preview-origin', anchor: anchor(preview.origin) },
      { id: 'preview-destination', anchor: anchor(preview.destination) },
    ];
  }, [preview]);
  const shown = useMemo<ShownRoutedPath | undefined>(
    () =>
      preview
        ? {
            line: preview.route.geometry.map((g): [number, number] => [g.lng, g.lat]),
            distanceM: preview.route.distanceM,
            durationS: preview.route.durationS,
            mode: preview.mode,
          }
        : undefined,
    [preview],
  );
  if (!preview || !shown) return null;
  const isOffline = offline ?? !online;
  if (isOffline || failedFor !== null) {
    return (
      <p role="status" className="m-0 text-base text-inkCharcoal" data-testid="route-preview-unavailable">
        {PREVIEW_UNAVAILABLE_NOTE}
      </p>
    );
  }
  return (
    <div data-testid="route-preview-map">
      <GeographicMap
        checkpoints={checkpoints}
        statuses={NO_STATUSES}
        currentIndex={0}
        mode="author"
        routedPreview={shown}
        routedLabel={PREVIEW_ROUTED_LABEL}
        onUnavailable={() => setFailedFor(preview)}
      />
    </div>
  );
}
