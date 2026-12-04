// <LocationConsent /> : explicit consent before the device position is used for search (geo-discovery 6.4).
//
// Props:
//   onConsentedFix(fix)   the visitor agreed and a fix was read (accuracy confirmed when over 100 m). The caller may
//                         then send it with `consented: true`. It is never stored here.
//   onManualPoint(p)      a typed coordinate (lat -90..90, lng -180..180). Not a device position, no consent needed.
//   onDecline()           the visitor chose "Not now" or location was denied. Search and the map pin keep working.
// One fix per button press (no watching). The service waits up to 15 seconds.
import { useState, type FormEvent } from 'react';
import { GEO_TIMEOUT_MS, POOR_ACCURACY_M, type GeoFix } from '../geo/geolocationService';
import { useGeolocation } from '../hooks/useGeolocation';
import { parseCoordinates } from './maps/AnchorPickerMap';
import type { LatLng } from './maps/types';
import { Button, Card, Input } from './ui';

export const CONSENT_PROVIDERS = [
  'Geoapify (through the GhostRoute server) receives your position to rank search results and routes. It is not stored or logged.',
  'OpenFreeMap supplies the map pictures. It does not receive your position.',
] as const;
export const DENIED_MESSAGE =
  'Location is off. You can still search by name, tap the map to drop a pin, or type coordinates below.';
export const UNAVAILABLE_MESSAGE =
  'Your position is not available right now. You can still search by name, tap the map to drop a pin, or type coordinates below.';
export const COORDINATE_ERROR = 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.';
export const POOR_ACCURACY_MESSAGE = (m: number) =>
  `Your position is only accurate to about ${Math.round(m)} m (more than ${POOR_ACCURACY_M} m). Use it anyway?`;

export interface LocationConsentProps {
  onConsentedFix(fix: GeoFix): void;
  onManualPoint(p: LatLng): void;
  onDecline?(): void;
}

function ManualPoint({ onManualPoint }: { onManualPoint(p: LatLng): void }) {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = parseCoordinates(lat, lng);
    if (!p) {
      setError(COORDINATE_ERROR);
      return;
    }
    setError(null);
    onManualPoint(p);
  };
  return (
    <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2" aria-label="Type coordinates">
      <Input label="Latitude" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} aria-invalid={error ? true : undefined} />
      <Input label="Longitude" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} aria-invalid={error ? true : undefined} />
      {error ? (
        <p role="alert" className="m-0 text-base font-semibold text-coral-ink sm:col-span-2">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="secondary" className="sm:col-span-2">
        Use these coordinates
      </Button>
    </form>
  );
}

export function LocationConsent({ onConsentedFix, onManualPoint, onDecline }: LocationConsentProps) {
  const geo = useGeolocation();
  const [pending, setPending] = useState<GeoFix | null>(null);
  const [declined, setDeclined] = useState(false);

  const read = async () => {
    setDeclined(false);
    setPending(null);
    const fix = await geo.capture();
    if (!fix) return;
    if (fix.accuracyM > POOR_ACCURACY_M) setPending(fix);
    else onConsentedFix(fix);
  };
  const decline = () => {
    setPending(null);
    setDeclined(true);
    onDecline?.();
  };

  const failure = geo.state === 'denied' ? DENIED_MESSAGE : geo.state === 'unavailable' || geo.state === 'error' ? UNAVAILABLE_MESSAGE : null;

  return (
    <Card data-testid="location-consent" aria-label="Use my location">
      <h2 className="mb-2 text-xl font-extrabold text-inkCharcoal">Use my location?</h2>
      <p className="mb-2 text-base text-inkCharcoal">Optional. If you agree, your position is read once, now:</p>
      <ul className="mb-3 list-disc space-y-1 pl-6 text-base text-inkCharcoal">
        {CONSENT_PROVIDERS.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>

      {pending ? (
        <div role="alert" className="mb-3 space-y-2" data-testid="accuracy-confirm">
          <p className="m-0 text-base font-semibold text-inkCharcoal">{POOR_ACCURACY_MESSAGE(pending.accuracyM)}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                const fix = pending;
                setPending(null);
                onConsentedFix(fix);
              }}
            >
              Use anyway
            </Button>
            <Button variant="secondary" onClick={() => void read()}>
              Try again
            </Button>
            <Button variant="ghost" onClick={decline}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mb-3 flex flex-wrap gap-2">
          <Button onClick={() => void read()} loading={geo.state === 'prompting'}>
            Use my location
          </Button>
          <Button variant="secondary" onClick={decline}>
            Not now
          </Button>
        </div>
      )}

      {geo.state === 'prompting' ? (
        <p role="status" className="mb-3 text-base text-inkCharcoal">
          Waiting for your position. This can take up to {GEO_TIMEOUT_MS / 1000} seconds.
        </p>
      ) : null}
      {failure ? (
        <p role="status" className="mb-3 text-base font-semibold text-inkCharcoal" data-testid="consent-failure">
          {failure}
        </p>
      ) : declined ? (
        <p role="status" className="mb-3 text-base text-inkCharcoal" data-testid="consent-declined">
          No problem. Search by name, tap the map to drop a pin, or type coordinates below.
        </p>
      ) : null}

      <details>
        <summary className="min-h-[44px] cursor-pointer py-2 text-base font-semibold text-inkCharcoal">Type coordinates instead</summary>
        <ManualPoint onManualPoint={onManualPoint} />
      </details>
    </Card>
  );
}
