// Optional GPS point for one checkpoint (Requirement 21). The author only adds a point where they have been
// or know the exact spot. Nothing is guessed or filled in for them. The first checkpoint is the start and
// the last is the destination. Coordinates stay in the draft until the route is published.
import {
  GeographicAnchorSchema,
  MAX_ANCHOR_ACCURACY_M,
  type GeographicAnchor,
} from '@ghostroute/core';
import { useState } from 'react';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { SatelliteIllustration } from '../../components/illustrated/GeoIllustrations';
import { AnchorPickerMap } from '../../components/maps/AnchorPickerMap';
import { Badge, Button, Input } from '../../components/ui';
import { POOR_ACCURACY_M } from '../../geo/geolocationService';
import { useGeolocation } from '../../hooks/useGeolocation';

export const ANCHOR_OPTIONAL_COPY =
  'Only add a GPS point where you have actually been, or you know the exact spot. A guessed point is worse than none.';
export const POOR_ACCURACY_WARNING =
  'This reading is not very precise. Move to open sky and try again, or keep it only if you are sure.';
export const LAT_ERROR = 'Latitude must be a number from -90 to 90.';
export const LNG_ERROR = 'Longitude must be a number from -180 to 180.';
export const ACCURACY_ERROR = `Enter how precise the point is, in metres (more than 0, up to ${MAX_ANCHOR_ACCURACY_M}).`;
export const GEO_FAILURE_COPY: Record<string, string> = {
  denied: 'Location access is off, so we could not read your position. You can enter the point by hand instead.',
  unavailable: 'Your position is not available right now. You can enter the point by hand instead.',
  error: 'Could not read your position. You can enter the point by hand instead.',
};

export const anchorFieldId = (checkpointId: string, field: string): string => `cp-${checkpointId}-anchor-${field}`;

/** Parses a decimal field. Empty or non-numeric text gives NaN. */
function num(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text);
}

export function describeAnchor(a: GeographicAnchor): string {
  const how = a.source === 'device' ? 'device location' : a.source === 'map-pin' ? 'map pin' : 'typed by hand';
  return `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)} (within about ${Math.round(a.accuracyM)} m, ${how})`;
}

export interface AnchorEditorProps {
  checkpointId: string;
  number: number;
  role: 'start' | 'destination' | 'middle';
  anchor: GeographicAnchor | undefined;
  onChange(anchor: GeographicAnchor | undefined): void;
}

export function AnchorEditor({ checkpointId, number, role, anchor, onChange }: AnchorEditorProps) {
  const geo = useGeolocation();
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [acc, setAcc] = useState('');
  const [source, setSource] = useState<'manual' | 'map-pin'>('manual');
  const [errors, setErrors] = useState<{ lat?: string; lng?: string; acc?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const roleLabel = role === 'start' ? ' (start point)' : role === 'destination' ? ' (destination)' : '';

  const useCurrent = async () => {
    setNotice(null);
    const fix = await geo.capture();
    if (!fix) return; // geo.state carries the reason
    const saved = GeographicAnchorSchema.safeParse({
      lat: fix.lat,
      lng: fix.lng,
      accuracyM: Math.max(fix.accuracyM, 1),
      capturedAt: new Date().toISOString(),
      source: 'device',
    });
    if (!saved.success) {
      setNotice(GEO_FAILURE_COPY.error ?? null);
      return;
    }
    onChange(saved.data);
    setNotice(fix.accuracyM > POOR_ACCURACY_M ? POOR_ACCURACY_WARNING : null);
  };

  const saveTyped = () => {
    const la = num(lat);
    const ln = num(lng);
    const ac = num(acc);
    const next: typeof errors = {};
    if (!Number.isFinite(la) || la < -90 || la > 90) next.lat = LAT_ERROR;
    if (!Number.isFinite(ln) || ln < -180 || ln > 180) next.lng = LNG_ERROR;
    if (!Number.isFinite(ac) || ac <= 0 || ac > MAX_ANCHOR_ACCURACY_M) next.acc = ACCURACY_ERROR;
    setErrors(next);
    if (next.lat || next.lng || next.acc) return;
    const saved = GeographicAnchorSchema.safeParse({
      lat: la,
      lng: ln,
      accuracyM: ac,
      capturedAt: new Date().toISOString(),
      source,
    });
    if (!saved.success) return;
    onChange(saved.data);
    setNotice(ac > POOR_ACCURACY_M ? POOR_ACCURACY_WARNING : null);
    setOpen(false);
  };

  const pinValue = (() => {
    const la = num(lat);
    const ln = num(lng);
    if (Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) return { lat: la, lng: ln };
    return anchor ? { lat: anchor.lat, lng: anchor.lng } : null;
  })();

  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 rounded-lg border-2 border-inkCharcoal bg-paper p-3 shadow-sticker-sm sm:p-4"
      data-testid={`anchor-editor-${number - 1}`}
    >
      <legend className="flex items-center gap-2 rounded-full border-2 border-inkCharcoal bg-oceanBlue-tint px-3 py-1 font-display text-base font-semibold">
        <SatelliteIllustration size={28} />
        GPS point{roleLabel} (optional)
      </legend>
      <p className="m-0 text-sm text-inkCharcoal-muted">{ANCHOR_OPTIONAL_COPY}</p>

      {anchor ? (
        <p
          className="m-0 flex flex-wrap items-center gap-2 rounded-md border-2 border-leafGreen bg-leafGreen-tint p-2 text-base"
          data-testid={`anchor-summary-${number - 1}`}
        >
          <Badge status="confirmed">GPS point saved</Badge>
          <span className="break-words">{describeAnchor(anchor)}</span>
        </p>
      ) : (
        <p className="m-0 rounded-md border-2 border-dashed border-inkCharcoal-muted bg-warmCream p-2 text-base">
          No GPS point for this checkpoint.
        </p>
      )}

      {notice ? (
        <p role="status" className="m-0 rounded-md border-2 border-inkCharcoal bg-sunshine-tint p-2 text-sm font-semibold">
          <span aria-hidden="true">⚠ </span>
          {notice}
        </p>
      ) : null}
      {!notice && (geo.state === 'denied' || geo.state === 'unavailable' || geo.state === 'error') ? (
        <p role="alert" className="m-0 flex items-center gap-2 rounded-md border-2 border-ghostPurple-ink bg-ghostPurple-tint p-2 text-sm font-semibold text-inkCharcoal">
          <GhostCheckpoint variant="uncertain" label="Location off" showLabel={false} size={36} />
          {GEO_FAILURE_COPY[geo.state]}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void useCurrent()} loading={geo.state === 'prompting'}>
          Use my current location
        </Button>
        <Button variant="secondary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Close point entry' : 'Enter or pick a point'}
        </Button>
        {anchor ? (
          <Button
            variant="ghost"
            aria-label={`Remove GPS point: checkpoint ${number}`}
            onClick={() => {
              onChange(undefined);
              setNotice(null);
            }}
          >
            Remove GPS point
          </Button>
        ) : null}
      </div>

      {open ? (
        <div
          className="flex flex-col gap-3 rounded-lg border-2 border-inkCharcoal bg-warmCream p-3"
          data-testid={`anchor-form-${number - 1}`}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              id={anchorFieldId(checkpointId, 'lat')}
              label="Latitude"
              inputMode="decimal"
              value={lat}
              error={errors.lat}
              onChange={(e) => {
                setLat(e.target.value);
                setSource('manual');
              }}
            />
            <Input
              id={anchorFieldId(checkpointId, 'lng')}
              label="Longitude"
              inputMode="decimal"
              value={lng}
              error={errors.lng}
              onChange={(e) => {
                setLng(e.target.value);
                setSource('manual');
              }}
            />
          </div>
          <Input
            id={anchorFieldId(checkpointId, 'acc')}
            label="How precise is this point? (metres)"
            description="Your honest estimate. A smaller number means more precise."
            inputMode="decimal"
            value={acc}
            error={errors.acc}
            onChange={(e) => setAcc(e.target.value)}
          />
          <AnchorPickerMap
            label={`Pick the point for checkpoint ${number} on the map`}
            value={pinValue}
            showManualEntry={false}
            onChange={(v) => {
              setLat(String(Number(v.lat.toFixed(6))));
              setLng(String(Number(v.lng.toFixed(6))));
              setSource('map-pin');
            }}
          />
          <div>
            <Button onClick={saveTyped}>Save GPS point</Button>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}