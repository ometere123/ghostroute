// Optional real-world map (Requirement 23.4 to 23.8). MapLibre is loaded lazily.
// It plots only author-set anchors and the device's own fix. It draws no roads,
// computes no routes and never prefetches or caches tiles.
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tokens } from '../../tokens';
import { NODE_LABELS, type RouteMapNodeKind } from '../illustrated/RouteMapNode';
import {
  CONNECTOR_LEGEND,
  ROUTED_PATH_LABEL,
  accuracyRing,
  boundsOf,
  buildGeoModel,
  formatDistance,
  formatDuration,
  type GeoModelInput,
} from './geoMapModel';
import { MAP_STYLE_URL, loadMapLibre, type MapLibreModule } from './loadMapLibre';
import { MAP_FRAME_CLASS, MapAttribution } from './MapAttribution';
import type { GeoUnavailableReason, LatLng, PositionFixView } from './types';
import { hasWebGL } from './webgl';

export interface GeographicMapProps extends GeoModelInput {
  currentFix?: PositionFixView | null;
  /** Called once when the map cannot be shown, so the parent can fall back. */
  onUnavailable?: (reason: Exclude<GeoUnavailableReason, 'offline'>) => void;
  /** Tailwind height classes for the map canvas. */
  heightClass?: string;
  className?: string;
  /** Legend wording for the routed line. Defaults to the saved-path label. */
  routedLabel?: string;
}

const MARKER_CLASS: Record<RouteMapNodeKind, string> = {
  start: 'bg-leafGreen',
  checkpoint: 'bg-warmCream',
  current: 'bg-oceanBlue',
  confirmed: 'bg-leafGreen',
  uncertain: 'bg-warmCream border-dashed border-ghostPurple',
  blocked: 'bg-coral',
  destination: 'bg-sunshine',
};

const CONNECTOR_SOURCE = 'gr-connectors';
const ACCURACY_SOURCE = 'gr-accuracy';
const ROUTED_SOURCE = 'gr-routed';

function markerElement(index: number, kind: RouteMapNodeKind, selected: boolean): HTMLElement {
  const el = document.createElement('div');
  const label = NODE_LABELS[kind];
  el.className =
    `flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-inkCharcoal text-base font-extrabold text-inkCharcoal shadow-sticker-sm ` +
    `${MARKER_CLASS[kind]}${selected ? ' ring-4 ring-tangerine' : ''}`;
  el.textContent = String(index + 1);
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', `Checkpoint ${index + 1}: ${label}${selected ? ', selected' : ''}`);
  el.title = `Checkpoint ${index + 1}: ${label}`;
  el.dataset['markerIndex'] = String(index);
  el.dataset['markerKind'] = kind;
  return el;
}

function fixElement(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'h-4 w-4 rounded-full border-[3px] border-warmCream bg-oceanBlue shadow';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'Your position from GPS');
  el.dataset['marker'] = 'fix';
  return el;
}

// The tsconfig "types" list excludes @types/geojson globals, so take the type from MapLibre's API.
type GeoJSONData = Parameters<GeoJSONSource['setData']>[0];
type LineFeatures = GeoJSONData;
type PolyFeatures = GeoJSONData;

export function GeographicMap({
  checkpoints,
  statuses,
  currentIndex,
  hideFuture,
  mode,
  selectedIndex,
  routedPath,
  routedPreview,
  currentFix = null,
  onUnavailable,
  heightClass = 'h-72',
  className = '',
  routedLabel = ROUTED_PATH_LABEL,
}: GeographicMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const libRef = useRef<MapLibreModule | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const failedRef = useRef(false);
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const [ready, setReady] = useState(false);

  const model = useMemo(
    () => buildGeoModel({ checkpoints, statuses, currentIndex, hideFuture, mode, selectedIndex, routedPath, ...(routedPreview ? { routedPreview } : {}) }),
    [checkpoints, statuses, currentIndex, hideFuture, mode, selectedIndex, routedPath, routedPreview],
  );

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    const fail = (reason: Exclude<GeoUnavailableReason, 'offline'>) => {
      if (cancelled || failedRef.current) return;
      failedRef.current = true;
      onUnavailableRef.current?.(reason);
    };
    if (!hasWebGL()) {
      fail('no-webgl');
      return () => {
        cancelled = true;
      };
    }
    loadMapLibre()
      .then((lib) => {
        if (cancelled || !containerRef.current) return;
        libRef.current = lib;
        const map = new lib.Map({
          container: containerRef.current,
          style: MAP_STYLE_URL,
          center: [0, 0],
          zoom: 1,
          // Attribution is rendered by this component, always visible, outside the canvas.
          attributionControl: false,
        });
        mapRef.current = map;
        // Before 'load' an error means the style, sprites or glyphs failed: fall back. After it, a single tile that fails
        // (flaky network) must not tear down a working map, so later errors are ignored.
        let loaded = false;
        map.on('error', () => {
          if (!loaded) fail('style-error');
        });
        map.on('load', () => {
          loaded = true;
          if (!cancelled) setReady(true);
        });
      })
      .catch(() => fail('load-error'));
    return () => {
      cancelled = true;
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync markers, connectors, accuracy circle and camera with props.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!ready || !map || !lib) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = model.markers.map((mk) =>
      new lib.Marker({ element: markerElement(mk.index, mk.kind, mk.selected) }).setLngLat([mk.lng, mk.lat]).addTo(map),
    );
    if (currentFix) {
      markersRef.current.push(new lib.Marker({ element: fixElement() }).setLngLat([currentFix.lng, currentFix.lat]).addTo(map));
    }

    const lines: LineFeatures = {
      type: 'FeatureCollection',
      features: model.connectors.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c } })),
    };
    const routedLine: LineFeatures = {
      type: 'FeatureCollection',
      features: model.routed
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: model.routed.line } }]
        : [],
    };
    const circle: PolyFeatures = {
      type: 'FeatureCollection',
      features: currentFix
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [accuracyRing(currentFix)] } }]
        : [],
    };
    const lineSrc = map.getSource(CONNECTOR_SOURCE) as GeoJSONSource | undefined;
    if (lineSrc) lineSrc.setData(lines);
    else {
      map.addSource(CONNECTOR_SOURCE, { type: 'geojson', data: lines });
      map.addLayer({
        id: CONNECTOR_SOURCE,
        type: 'line',
        source: CONNECTOR_SOURCE,
        paint: { 'line-color': tokens.color.inkCharcoal, 'line-width': 3, 'line-dasharray': [2, 2] },
      });
    }
    const routedSrc = map.getSource(ROUTED_SOURCE) as GeoJSONSource | undefined;
    if (routedSrc) routedSrc.setData(routedLine);
    else {
      map.addSource(ROUTED_SOURCE, { type: 'geojson', data: routedLine });
      map.addLayer({
        id: ROUTED_SOURCE,
        type: 'line',
        source: ROUTED_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': tokens.color.oceanBlue, 'line-width': 5 },
      });
    }
    const circleSrc = map.getSource(ACCURACY_SOURCE) as GeoJSONSource | undefined;
    if (circleSrc) circleSrc.setData(circle);
    else {
      map.addSource(ACCURACY_SOURCE, { type: 'geojson', data: circle });
      map.addLayer({
        id: ACCURACY_SOURCE,
        type: 'fill',
        source: ACCURACY_SOURCE,
        paint: { 'fill-color': tokens.color.oceanBlue, 'fill-opacity': 0.18, 'fill-outline-color': tokens.color.oceanBlue },
      });
    }

    const points: LatLng[] = model.markers.map((m) => ({ lat: m.lat, lng: m.lng }));
    if (currentFix) points.push(currentFix);
    // A previewed provider route is fitted whole, so a bend outside the two end markers stays in view.
    if (routedPreview && model.routed) for (const [lng, lat] of model.routed.line) points.push({ lat, lng });
    const b = boundsOf(points);
    if (b) {
      if (points.length === 1) map.jumpTo({ center: b[0], zoom: 16 });
      else map.fitBounds(b, { padding: 48, maxZoom: 17, duration: 0 });
    }
  }, [ready, model, currentFix, routedPreview]);

  const hasConnectors = model.connectors.length > 0;
  const routed = model.routed;
  const plotted = model.markers.length;

  return (
    <figure className={`m-0 ${className}`} data-testid="geographic-map">
      <div
        ref={containerRef}
        role="region"
        aria-label={`Geographic map with ${plotted} located checkpoint${plotted === 1 ? '' : 's'}${currentFix ? ' and your GPS position' : ''}`}
        className={`${MAP_FRAME_CLASS} ${heightClass}`}
        data-testid="geographic-map-canvas"
      />
      <figcaption className="mt-3 flex flex-wrap items-center gap-2 text-sm text-inkCharcoal">
        {hasConnectors ? (
          <p
            className="m-0 inline-flex items-center gap-2 rounded-full border-2 border-inkCharcoal bg-sunshine-tint px-3 py-1"
            data-testid="connector-legend"
          >
            <svg width="28" height="6" aria-hidden="true" className="shrink-0">
              <line x1="0" y1="3" x2="28" y2="3" className="stroke-inkCharcoal" strokeWidth="3" strokeDasharray="5 4" />
            </svg>
            <span>{CONNECTOR_LEGEND}</span>
          </p>
        ) : null}
        {routed ? (
          <p
            className="m-0 inline-flex flex-wrap items-center gap-2 rounded-full border-2 border-inkCharcoal bg-oceanBlue-tint px-3 py-1"
            data-testid="routed-legend"
          >
            <svg width="28" height="6" aria-hidden="true" className="shrink-0">
              <line x1="0" y1="3" x2="28" y2="3" className="stroke-inkCharcoal" strokeWidth="5" />
            </svg>
            <span>{routedLabel}</span>
            <span data-testid="routed-stats">
              {formatDistance(routed.distanceM)}, {formatDuration(routed.durationS)} ({routed.mode === 'walk' ? 'walking' : 'driving'})
            </span>
          </p>
        ) : null}
        <MapAttribution geoapify={routed !== null} />
      </figcaption>
    </figure>
  );
}
