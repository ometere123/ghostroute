// <RoutePlanner /> : Workflow A, plan a route between two confirmed places (geo-discovery 7.3).
//
// Origin and destination each come from a confirmed search result, a consented device position, the map pin
// the host passes in (`mapPin`), or typed coordinates. Nothing is picked for the author. Walking and Driving
// buttons appear only once both places are set; pressing one asks the Geo_Proxy for a route in that mode.
//
// What is shown comes from the provider response: distance and duration are labelled "calculated by the
// provider", a straight-line figure is labelled "straight-line, not walking distance", and Geoapify and
// OpenStreetMap attribution is always visible. When there is no route, nothing is drawn and no road is invented.
// When search and routing are unavailable, the author can still place pins or type coordinates and see a
// dashed "not roads" connector.
//
// Props:
//   mapPin                  the latest pin dropped on the host map (or null). "Use the map pin" copies it.
//   onRequestMapPin()       ask the host to switch to pin-drop mode.
//   onPreview(candidate)    a search result was picked (centre the host map). Optional.
//   bias                    optional search bias (a consented position or the map centre).
//   onTurnIntoGhostRoute    the author pressed "Turn into a GhostRoute" with a route that has maneuvers.
//   route / search / offline  test seams. They default to the Geo_Proxy client and navigator.onLine.
// Coordinates live in component state only. Nothing here stores or logs them.
import { formatStraightLineDistance, haversineMeters } from '@ghostroute/core';
import type { GeoPlaceCandidate, GeoRouteResponse } from '@ghostroute/core';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { geoFailureMessage, geoRoute, isUnavailableBody, type GeoClient, type GeoPoint } from '../api/geoClient';
import type { GeoFix } from '../geo/geolocationService';
import { LocationConsent } from './LocationConsent';
import type { LatLng } from './maps/types';
import { SearchBox } from './SearchBox';
import { Badge, Button, Card } from './ui';

export type PlannedRoute = NonNullable<Extract<GeoRouteResponse, { route: unknown }>['route']>;
export type PlanMode = 'walk' | 'drive';
export type PlaceSource = 'search' | 'device' | 'map-pin' | 'manual';
export interface PlannerPlace {
  label: string;
  lat: number;
  lng: number;
  source: PlaceSource;
}

export const QUOTA_PLANNER_MESSAGE = 'Search and routing unavailable today';
export const QUOTA_PLANNER_HELP =
  'You can still drop pins on the map or type coordinates. A dashed line between them shows the straight-line order, not roads.';
export const NO_ROUTE_MESSAGE =
  'No route found between these two places for this mode. Nothing is drawn, and GhostRoute does not guess a road. Try the other mode, or move a pin.';
export const NO_MANEUVERS_MESSAGE = 'The provider sent a path but no step-by-step turns, so there is nothing to turn into checkpoints.';
export const NOT_ROADS_NOTE = 'Dashed line: straight line between the two points, not roads or walking paths.';
export const PROVIDER_DISTANCE_LABEL = 'Distance and time calculated by the provider (Geoapify)';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const NO_PIN_YET = 'Drop a pin on the map first, then come back and use it here.';

type Slot = 'origin' | 'destination';
type RouteFn = GeoClient['route'];

export type PlannerOutcome =
  | { kind: 'idle' }
  | { kind: 'loading'; mode: PlanMode }
  | { kind: 'route'; mode: PlanMode; route: PlannedRoute }
  | { kind: 'no-route'; mode: PlanMode }
  | { kind: 'failure'; code: string; message: string; mode: PlanMode };

export interface PlannerPreview {
  route: PlannedRoute;
  mode: PlanMode;
  origin: LatLng;
  destination: LatLng;
}

export interface RoutePlannerProps {
  /** Origin to start with (for example from "Plan a route from here"). Never read from the URL. */
  initialOrigin?: PlannerPlace | null;
  /** Called with the route for the current origin, destination and mode, or null when there is none. */
  onPreviewRoute?(p: PlannerPreview | null): void;
  mapPin?: LatLng | null;
  onRequestMapPin?(): void;
  onPreview?(candidate: GeoPlaceCandidate): void;
  bias?: GeoPoint;
  onTurnIntoGhostRoute(input: { route: PlannedRoute; mode: PlanMode }): void;
  route?: RouteFn;
  search?: ComponentProps<typeof SearchBox>['search'];
  offline?: boolean;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}
export function formatDuration(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

const SOURCE_TEXT: Record<PlaceSource, string> = {
  search: 'from search',
  device: 'your device position',
  'map-pin': 'map pin',
  manual: 'typed coordinates',
};
const coordLabel = (p: LatLng) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;

function SlotCard({
  title,
  place,
  open,
  onToggle,
  onClear,
}: {
  title: string;
  place: PlannerPlace | null;
  open: boolean;
  onToggle(): void;
  onClear(): void;
}) {
  return (
    <Card tone={place ? 'cream' : 'paper'} aria-label={title} data-testid={`slot-${title.toLowerCase()}`}>
      <h3 className="mb-1 text-lg font-extrabold text-inkCharcoal">{title}</h3>
      {place ? (
        <p className="mb-2 text-base text-inkCharcoal">
          <Badge status="confirmed">Set</Badge> <span className="font-semibold">{place.label}</span> ({SOURCE_TEXT[place.source]})
        </p>
      ) : (
        <p className="mb-2 text-base text-inkCharcoal">
          <Badge status="uncertain">Not set yet</Badge> Choose a place by search, your position, a map pin or coordinates.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant={place ? 'secondary' : 'primary'} aria-expanded={open} onClick={onToggle}>
          {open ? `Close ${title.toLowerCase()} options` : place ? `Change ${title.toLowerCase()}` : `Set ${title.toLowerCase()}`}
        </Button>
        {place ? (
          <Button variant="ghost" onClick={onClear}>
            Clear {title.toLowerCase()}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

function PinsConnector({ a, b }: { a: PlannerPlace; b: PlannerPlace }) {
  const d = haversineMeters({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });
  return (
    <figure className="m-0 grid gap-2" data-testid="pins-connector">
      <svg viewBox="0 0 240 60" role="img" aria-label="Two points joined by a dashed straight line. Not roads." className="h-16 w-full max-w-sm">
        <line x1="24" y1="30" x2="216" y2="30" stroke="#263238" strokeWidth="3" strokeDasharray="8 6" />
        <circle cx="24" cy="30" r="9" fill="#FF9635" stroke="#263238" strokeWidth="3" />
        <circle cx="216" cy="30" r="9" fill="#08C5DF" stroke="#263238" strokeWidth="3" />
      </svg>
      <figcaption className="text-base text-inkCharcoal">
        {NOT_ROADS_NOTE} Between the two points: {formatStraightLineDistance(d)}.
      </figcaption>
    </figure>
  );
}

export function RoutePlanner({
  initialOrigin = null,
  onPreviewRoute,
  mapPin = null,
  onRequestMapPin,
  onPreview,
  bias,
  onTurnIntoGhostRoute,
  route = geoRoute,
  search,
  offline,
}: RoutePlannerProps) {
  const [origin, setOrigin] = useState<PlannerPlace | null>(initialOrigin);
  const [destination, setDestination] = useState<PlannerPlace | null>(null);
  const [editing, setEditing] = useState<Slot | null>(null);
  const [outcome, setOutcome] = useState<PlannerOutcome>({ kind: 'idle' });
  const [consented, setConsented] = useState(initialOrigin?.source === 'device');
  // Sequence id + AbortController: any change of origin, destination or mode invalidates the request in flight.
  const seq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const invalidate = () => {
    seq.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
  };
  // The tuple (origin, destination, mode) a result was computed for. Convert only while it still matches.
  const [resultKey, setResultKey] = useState<string | null>(null);
  const keyOf = (o: PlannerPlace | null, d: PlannerPlace | null, mode: PlanMode) =>
    o && d ? `${o.lat},${o.lng}|${d.lat},${d.lng}|${mode}` : null;

  // A new place makes any earlier answer wrong for the new pair.
  useEffect(() => {
    invalidate();
    setOutcome({ kind: 'idle' });
    setResultKey(null);
  }, [origin, destination]);
  useEffect(() => () => invalidate(), []);

  const setPlace = (slot: Slot, p: PlannerPlace) => {
    if (slot === 'origin') setOrigin(p);
    else setDestination(p);
    setEditing(null);
  };
  const clear = (slot: Slot) => {
    if (slot === 'origin') setOrigin(null);
    else setDestination(null);
  };

  const request = async (mode: PlanMode) => {
    if (!origin || !destination) return;
    invalidate();
    const mine = seq.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const key = keyOf(origin, destination, mode);
    setResultKey(null);
    setOutcome({ kind: 'loading', mode });
    const includesDevicePosition = origin.source === 'device' || destination.source === 'device';
    const r = await route(
      {
        mode,
        waypoints: [
          { lat: origin.lat, lng: origin.lng },
          { lat: destination.lat, lng: destination.lng },
        ],
        ...(includesDevicePosition ? { includesDevicePosition: true, consent: consented } : {}),
      },
      controller.signal,
    );
    // A newer request, or a changed origin, destination or mode, made this answer stale: drop it.
    if (mine !== seq.current || controller.signal.aborted) return;
    if (r.state === 'ok') {
      if (isUnavailableBody(r.data)) {
        setOutcome({ kind: 'failure', code: 'no-key', mode, message: geoFailureMessage('no-key') });
      } else if ('route' in r.data && r.data.route) {
        setOutcome({ kind: 'route', mode, route: r.data.route });
        setResultKey(key);
      } else {
        setOutcome({ kind: 'no-route', mode });
      }
      return;
    }
    const message =
      r.state === 'quota-exhausted' ? QUOTA_PLANNER_MESSAGE : geoFailureMessage(r.state, r.state === 'error' ? r.message : undefined);
    setOutcome({ kind: 'failure', code: r.state, mode, message });
  };

  const both = origin && destination ? { origin, destination } : null;
  const maneuverCount = outcome.kind === 'route' ? outcome.route.legs.reduce((n, l) => n + l.steps.length, 0) : 0;
  const routeIsCurrent = outcome.kind === 'route' && resultKey !== null && resultKey === keyOf(origin, destination, outcome.mode);
  const loading = outcome.kind === 'loading';
  const previewRoute = routeIsCurrent && outcome.kind === 'route' ? outcome.route : null;
  const previewMode = outcome.kind === 'route' ? outcome.mode : null;
  const onPreviewRef = useRef(onPreviewRoute);
  onPreviewRef.current = onPreviewRoute;
  useEffect(() => {
    if (previewRoute && previewMode && origin && destination) {
      onPreviewRef.current?.({
        route: previewRoute,
        mode: previewMode,
        origin: { lat: origin.lat, lng: origin.lng },
        destination: { lat: destination.lat, lng: destination.lng },
      });
    } else onPreviewRef.current?.(null);
  }, [previewRoute, previewMode, origin, destination]);
  const showPins = outcome.kind === 'failure' && both !== null;

  const panel = (slot: Slot) => (
    <div className="grid gap-4 rounded-lg border-2 border-inkCharcoal bg-warmCream p-3" data-testid={`panel-${slot}`}>
      <SearchBox
        label={slot === 'origin' ? 'Search for the starting place' : 'Search for the destination'}
        onConfirm={(c) => setPlace(slot, { label: c.label, lat: c.lat, lng: c.lng, source: 'search' })}
        onManualPoint={(p) => setPlace(slot, { label: coordLabel(p), lat: p.lat, lng: p.lng, source: 'manual' })}
        {...(onRequestMapPin ? { onRequestMapPin } : {})}
        {...(onPreview ? { onPreview } : {})}
        {...(bias ? { bias } : {})}
        consent={consented}
        {...(search ? { search } : {})}
        {...(offline !== undefined ? { offline } : {})}
      />
      <div className="grid gap-2">
        <Button
          variant="secondary"
          disabled={!mapPin}
          onClick={() => mapPin && setPlace(slot, { label: coordLabel(mapPin), lat: mapPin.lat, lng: mapPin.lng, source: 'map-pin' })}
        >
          Use the map pin
        </Button>
        {!mapPin ? <p className="m-0 text-base text-inkCharcoal">{NO_PIN_YET}</p> : null}
      </div>
      <LocationConsent
        onConsentedFix={(fix: GeoFix) => {
          setConsented(true);
          setPlace(slot, { label: 'My position', lat: fix.lat, lng: fix.lng, source: 'device' });
        }}
        onManualPoint={(p) => setPlace(slot, { label: coordLabel(p), lat: p.lat, lng: p.lng, source: 'manual' })}
      />
    </div>
  );

  return (
    <section aria-labelledby="planner-heading" className="grid gap-4" data-testid="route-planner">
      <h2 id="planner-heading" className="m-0 text-2xl font-extrabold text-inkCharcoal">
        Where are you going?
      </h2>
      <SlotCard
        title="Origin"
        place={origin}
        open={editing === 'origin'}
        onToggle={() => setEditing(editing === 'origin' ? null : 'origin')}
        onClear={() => clear('origin')}
      />
      {editing === 'origin' ? panel('origin') : null}
      <SlotCard
        title="Destination"
        place={destination}
        open={editing === 'destination'}
        onToggle={() => setEditing(editing === 'destination' ? null : 'destination')}
        onClear={() => clear('destination')}
      />
      {editing === 'destination' ? panel('destination') : null}

      {both ? (
        <div role="group" aria-label="How are you travelling?" className="flex flex-wrap gap-2" data-testid="mode-buttons">
          {(['walk', 'drive'] as const).map((m) => (
            <Button
              key={m}
              size="lg"
              variant={outcome.kind !== 'idle' && 'mode' in outcome && outcome.mode === m ? 'primary' : 'secondary'}
              aria-pressed={outcome.kind !== 'idle' && 'mode' in outcome && outcome.mode === m}
              loading={outcome.kind === 'loading' && outcome.mode === m}
              onClick={() => void request(m)}
            >
              {m === 'walk' ? 'Walking' : 'Driving'}
            </Button>
          ))}
        </div>
      ) : (
        <p className="m-0 text-base text-inkCharcoal" data-testid="modes-hint">
          Set the origin and the destination to choose Walking or Driving.
        </p>
      )}

      <div aria-live="polite" className="grid gap-3">
        {outcome.kind === 'loading' ? <p role="status" className="m-0 text-base font-semibold">Finding a route...</p> : null}

        {outcome.kind === 'no-route' ? (
          <Card tone="ghost" role="status" data-testid="no-route">
            <Badge status="uncertain">No route found</Badge>
            <p className="mb-0 mt-2 text-base">{NO_ROUTE_MESSAGE}</p>
          </Card>
        ) : null}

        {outcome.kind === 'failure' ? (
          <Card tone="sunshine" role="alert" data-testid="planner-failure" data-code={outcome.code}>
            <Badge status="blocked">{outcome.code === 'offline' ? 'Offline' : 'Routing unavailable'}</Badge>
            <p className="mb-0 mt-2 text-base font-semibold">{outcome.message}</p>
            {outcome.code === 'quota-exhausted' || outcome.code === 'no-key' ? (
              <p className="mb-0 mt-2 text-base">{QUOTA_PLANNER_HELP}</p>
            ) : (
              <p className="mb-0 mt-2 text-base">You can still use pins or typed coordinates for the two places.</p>
            )}
          </Card>
        ) : null}
        {showPins && both ? <PinsConnector a={both.origin} b={both.destination} /> : null}

        {outcome.kind === 'route' && both && routeIsCurrent ? (
          <Card tone="cream" data-testid="route-result">
            <Badge status="info">{outcome.mode === 'walk' ? 'Walking' : 'Driving'}</Badge>
            <p className="mb-1 mt-2 text-lg font-bold">
              {formatDistance(outcome.route.distanceM)}, about {formatDuration(outcome.route.durationS)}
            </p>
            <p className="m-0 text-base">{PROVIDER_DISTANCE_LABEL}.</p>
            <p className="mb-2 mt-1 text-base">
              Straight line between the two places:{' '}
              {formatStraightLineDistance(
                haversineMeters({ lat: both.origin.lat, lng: both.origin.lng }, { lat: both.destination.lat, lng: both.destination.lng }),
              )}
              .
            </p>
            <p className="m-0 text-sm" data-testid="planner-attribution">
              {outcome.route.attribution} · {OSM_ATTRIBUTION}
            </p>
            {maneuverCount === 0 ? <p className="mb-0 mt-2 text-base font-semibold">{NO_MANEUVERS_MESSAGE}</p> : null}
            <Button
              size="lg"
              className="mt-3"
              disabled={maneuverCount === 0 || loading || !routeIsCurrent}
              onClick={() => {
                if (!routeIsCurrent || loading) return;
                onTurnIntoGhostRoute({ route: outcome.route, mode: outcome.mode });
              }}
            >
              Turn into a GhostRoute
            </Button>
            <p className="mb-0 mt-2 text-sm">
              Each provider step becomes a checkpoint. You then add a landmark for every step before the route can be shared.
            </p>
          </Card>
        ) : null}
      </div>
    </section>
  );
}
