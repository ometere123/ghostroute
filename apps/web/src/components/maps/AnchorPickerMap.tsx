// Author tool: drop or drag a pin to set a checkpoint's real-world location.
// Falls back to manual coordinate entry offline or when the map can't load.
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { tokens } from '../../tokens';
import { GhostCheckpoint } from '../illustrated/GhostCheckpoint';
import { MapPinIllustration } from '../illustrated/GeoIllustrations';
import { MAP_STYLE_URL, loadMapLibre } from './loadMapLibre';
import { MAP_FRAME_CLASS, MapAttribution } from './MapAttribution';
import type { LatLng } from './types';
import { hasWebGL } from './webgl';

export interface AnchorPickerMapProps {
  value: { lat: number; lng: number } | null;
  onChange(v: { lat: number; lng: number }): void;
  label: string;
  /** Show the picker's own latitude/longitude form. A parent that owns its own coordinate fields passes false. */
  showManualEntry?: boolean;
}

export const OFFLINE_PICKER_MESSAGE = 'Map unavailable offline — enter coordinates manually';
export const BROKEN_PICKER_MESSAGE = 'Map unavailable — enter coordinates manually';
/** Same cases when the parent owns the coordinate fields: it points at them instead of showing its own. */
export const OFFLINE_PICKER_MESSAGE_PARENT_FORM = 'Map unavailable offline — type the coordinates in the fields above';
export const BROKEN_PICKER_MESSAGE_PARENT_FORM = 'Map unavailable — type the coordinates in the fields above';

/** ~0.1 m precision is plenty and keeps values readable. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function parseCoordinates(latText: string, lngText: string): LatLng | null {
  if (latText.trim() === '' || lngText.trim() === '') return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat: round6(lat), lng: round6(lng) };
}

function ManualEntry({ value, onChange }: Pick<AnchorPickerMapProps, 'value' | 'onChange'>) {
  const id = useId();
  const [lat, setLat] = useState(value ? String(value.lat) : '');
  const [lng, setLng] = useState(value ? String(value.lng) : '');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseCoordinates(lat, lng);
    if (!parsed) {
      setError('Enter a latitude from -90 to 90 and a longitude from -180 to 180.');
      return;
    }
    setError(null);
    onChange(parsed);
  };
  const input = 'min-h-[44px] w-full rounded-xl border-2 border-inkCharcoal bg-paper px-3 text-base text-inkCharcoal';
  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" noValidate>
      <label htmlFor={`${id}-lat`} className="text-sm font-semibold text-inkCharcoal">
        Latitude
        <input id={`${id}-lat`} inputMode="decimal" className={input} value={lat} onChange={(e) => setLat(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} />
      </label>
      <label htmlFor={`${id}-lng`} className="text-sm font-semibold text-inkCharcoal">
        Longitude
        <input id={`${id}-lng`} inputMode="decimal" className={input} value={lng} onChange={(e) => setLng(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} />
      </label>
      <button type="submit" className="min-h-[44px] rounded-full border-[3px] border-inkCharcoal bg-tangerine px-4 font-bold text-inkCharcoal focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-inkCharcoal">
        Set location
      </button>
      {error ? (
        <p id={`${id}-err`} role="alert" className="text-sm text-coral-ink sm:col-span-3">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function AnchorPickerMap({ value, onChange, label, showManualEntry = true }: AnchorPickerMapProps) {
  const online = useOnlineStatus();
  const [webgl] = useState(hasWebGL);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const makeMarkerRef = useRef<((p: LatLng) => Marker) | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialRef = useRef(value);

  const mapAvailable = online && webgl && !failed;

  useEffect(() => {
    if (!mapAvailable) return;
    let cancelled = false;
    loadMapLibre()
      .then((lib) => {
        if (cancelled || !containerRef.current) return;
        const start = initialRef.current;
        const map = new lib.Map({
          container: containerRef.current,
          style: MAP_STYLE_URL,
          // Initial viewport only. Nothing is stored until the author drops a pin.
          center: start ? [start.lng, start.lat] : [0, 0],
          zoom: start ? 16 : 1,
          attributionControl: false,
        });
        mapRef.current = map;
        map.on('error', () => {
          if (!cancelled) setFailed(true);
        });
        const emit = (p: LatLng) => onChangeRef.current({ lat: round6(p.lat), lng: round6(p.lng) });
        makeMarkerRef.current = (p: LatLng) => {
          const m = new lib.Marker({ draggable: true, color: tokens.color.tangerine }).setLngLat([p.lng, p.lat]).addTo(map);
          m.on('dragend', () => {
            const ll = m.getLngLat();
            emit({ lat: ll.lat, lng: ll.lng });
          });
          return m;
        };
        if (start) markerRef.current = makeMarkerRef.current(start);
        map.on('click', (e) => emit({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      markerRef.current?.remove();
      markerRef.current = null;
      makeMarkerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [mapAvailable]);

  // Keep the pin in sync with the controlled value.
  useEffect(() => {
    if (!value) return;
    if (markerRef.current) markerRef.current.setLngLat([value.lng, value.lat]);
    else if (makeMarkerRef.current) markerRef.current = makeMarkerRef.current(value);
  }, [value]);

  const fallbackMessage = showManualEntry
    ? online
      ? BROKEN_PICKER_MESSAGE
      : OFFLINE_PICKER_MESSAGE
    : online
      ? BROKEN_PICKER_MESSAGE_PARENT_FORM
      : OFFLINE_PICKER_MESSAGE_PARENT_FORM;

  return (
    <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0" data-testid="anchor-picker">
      <legend className="flex items-center gap-2 font-display text-base font-bold text-inkCharcoal">
        <MapPinIllustration size={32} />
        {label}
      </legend>
      {mapAvailable ? (
        <>
          <div
            ref={containerRef}
            role="region"
            aria-label={`${label}: tap the map to drop a pin, then drag it to adjust`}
            className={`h-64 sm:h-72 ${MAP_FRAME_CLASS}`}
            data-testid="anchor-picker-canvas"
          />
          <MapAttribution />
        </>
      ) : (
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border-2 border-ghostPurple-ink bg-ghostPurple-tint p-3 text-base text-inkCharcoal"
          data-testid="anchor-picker-fallback"
        >
          <GhostCheckpoint variant="stale" label="Map unavailable" showLabel={false} size={48} />
          <p className="m-0">{fallbackMessage}</p>
        </div>
      )}
      {showManualEntry ? (
        <p className="text-base text-inkCharcoal" aria-live="polite" data-testid="anchor-readout">
          {value ? `Lat ${value.lat.toFixed(6)}, Lng ${value.lng.toFixed(6)}` : 'No location set yet.'}
        </p>
      ) : null}
      {showManualEntry ? (
        mapAvailable ? (
          <details>
            <summary className="min-h-[44px] cursor-pointer py-2 text-base font-semibold text-inkCharcoal">Enter coordinates instead</summary>
            <ManualEntry value={value} onChange={onChange} />
          </details>
        ) : (
          <ManualEntry value={value} onChange={onChange} />
        )
      ) : null}
    </fieldset>
  );
}