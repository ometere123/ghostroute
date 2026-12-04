// <HomeMap /> : the map-first home (geo-discovery 6.2). Lazy MapLibre on OpenFreeMap (colourful "liberty" style).
//
// Props (all optional):
//   pin / onPinChange        a pin the visitor drops by tapping (or drags). Typed/pinned points are not device positions.
//   focus                    a place to centre on (for example a search candidate before "Confirm place"). No pin is saved.
//   onCenterChange(center)   fired after the visitor pans or zooms, so SearchBox can bias toward the map centre.
//   onStartRealRoute         passed to the fallback Adventure demo ("Start a real route").
//
// Offline, without WebGL, or when the style/tiles fail, it shows a text message, the illustrated hero and the local
// Adventure demo instead. It never fetches or caches tiles itself (the service worker does not cache them either).
// Attribution for OpenFreeMap and Geoapify is always shown beside a live map.
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { tokens } from '../tokens';
import { DemoJourney } from './DemoJourney';
import { MapPinIllustration } from './illustrated/GeoIllustrations';
import { MAP_STYLE_URL, loadMapLibre } from './maps/loadMapLibre';
import { MAP_FRAME_CLASS, MapAttribution } from './maps/MapAttribution';
import type { LatLng } from './maps/types';
import { hasWebGL } from './maps/webgl';

export const HOME_MAP_OFFLINE_MESSAGE = 'The map needs a connection. You can still try the demo and open saved routes.';
export const HOME_MAP_BROKEN_MESSAGE = 'The map could not load on this device. You can still try the demo and open saved routes.';
export const GEOAPIFY_ATTRIBUTION = { text: 'Search and routing: Geoapify', href: 'https://www.geoapify.com/' } as const;

export interface HomeMapProps {
  pin?: LatLng | null;
  onPinChange?(p: LatLng): void;
  focus?: LatLng | null;
  onCenterChange?(c: LatLng): void;
  onStartRealRoute?(): void;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function HomeMap({ pin = null, onPinChange, focus = null, onCenterChange, onStartRealRoute }: HomeMapProps) {
  const online = useOnlineStatus();
  const [webgl] = useState(hasWebGL);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const pinMarker = useRef<Marker | null>(null);
  const focusMarker = useRef<Marker | null>(null);
  const makeMarker = useRef<((p: LatLng, color: string, draggable: boolean) => Marker) | null>(null);
  const onPinRef = useRef(onPinChange);
  onPinRef.current = onPinChange;
  const onCenterRef = useRef(onCenterChange);
  onCenterRef.current = onCenterChange;
  const initial = useRef({ pin, focus });

  const mapAvailable = online && webgl && !failed;

  useEffect(() => {
    if (!mapAvailable) return;
    let cancelled = false;
    loadMapLibre()
      .then((lib) => {
        if (cancelled || !containerRef.current) return;
        const start = initial.current.focus ?? initial.current.pin;
        const map = new lib.Map({
          container: containerRef.current,
          style: MAP_STYLE_URL,
          center: start ? [start.lng, start.lat] : [0, 20],
          zoom: start ? 15 : 1.5,
          attributionControl: false,
        });
        mapRef.current = map;
        map.on('error', () => {
          if (!cancelled) setFailed(true);
        });
        const emitPin = (p: LatLng) => onPinRef.current?.({ lat: round6(p.lat), lng: round6(p.lng) });
        makeMarker.current = (p, color, draggable) => {
          const m = new lib.Marker({ draggable, color }).setLngLat([p.lng, p.lat]).addTo(map);
          if (draggable) {
            m.on('dragend', () => {
              const ll = m.getLngLat();
              emitPin({ lat: ll.lat, lng: ll.lng });
            });
          }
          return m;
        };
        if (initial.current.pin) pinMarker.current = makeMarker.current(initial.current.pin, tokens.color.tangerine, true);
        if (initial.current.focus) focusMarker.current = makeMarker.current(initial.current.focus, tokens.color.oceanBlue, false);
        map.on('click', (e) => emitPin({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
        map.on('moveend', () => {
          const c = map.getCenter();
          onCenterRef.current?.({ lat: round6(c.lat), lng: round6(c.lng) });
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      pinMarker.current?.remove();
      focusMarker.current?.remove();
      pinMarker.current = null;
      focusMarker.current = null;
      makeMarker.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [mapAvailable]);

  useEffect(() => {
    if (!pin) {
      pinMarker.current?.remove();
      pinMarker.current = null;
      return;
    }
    if (pinMarker.current) pinMarker.current.setLngLat([pin.lng, pin.lat]);
    else if (makeMarker.current) pinMarker.current = makeMarker.current(pin, tokens.color.tangerine, true);
  }, [pin]);

  useEffect(() => {
    if (!focus) {
      focusMarker.current?.remove();
      focusMarker.current = null;
      return;
    }
    if (focusMarker.current) focusMarker.current.setLngLat([focus.lng, focus.lat]);
    else if (makeMarker.current) focusMarker.current = makeMarker.current(focus, tokens.color.oceanBlue, false);
    mapRef.current?.jumpTo({ center: [focus.lng, focus.lat], zoom: 16 });
  }, [focus]);

  if (!mapAvailable) {
    return (
      <section aria-label="Home map unavailable" className="space-y-4" data-testid="home-map-fallback">
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border-[3px] border-inkCharcoal bg-oceanBlue-tint p-4 text-lg text-inkCharcoal"
        >
          <MapPinIllustration size={64} />
          <p className="m-0">{!online ? HOME_MAP_OFFLINE_MESSAGE : HOME_MAP_BROKEN_MESSAGE}</p>
        </div>
        <DemoJourney onStartRealRoute={onStartRealRoute ?? (() => {})} />
      </section>
    );
  }

  return (
    <section aria-label="Home map" className="space-y-2" data-testid="home-map">
      <div
        ref={containerRef}
        role="region"
        aria-label="Map. Tap to drop a pin, then drag it to adjust."
        className={`h-72 sm:h-96 ${MAP_FRAME_CLASS}`}
        data-testid="home-map-canvas"
      />
      <div className="flex flex-wrap items-center gap-2">
        <MapAttribution />
        <a
          href={GEOAPIFY_ATTRIBUTION.href}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="geoapify-attribution"
          className="inline-block rounded-full border-2 border-inkCharcoal bg-paper px-3 py-1 text-sm font-semibold text-oceanBlue-ink underline underline-offset-2"
        >
          {GEOAPIFY_ATTRIBUTION.text}
        </a>
      </div>
    </section>
  );
}
