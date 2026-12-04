// <GeoContextPanel /> : Workflow B place lookup inside the create/review flow (geo-discovery Requirement 6).
//
// 1. The author may pick an area by search or map pin. It is only a bias for lookups. It is never written
//    into a checkpoint.
// 2. Each landmark the compiler found gets "Find on map". Candidates from autocomplete are listed in a
//    clarification card. Nothing is pre-selected, even for one candidate.
// 3. Picking a candidate sets that checkpoint's anchor with provenance 'provider'. "Mark as unmapped"
//    leaves it unresolved and unverified. "Confirm with GPS" (after the author allows location) or
//    "Confirm with pin" sets provenance 'user-confirmed'.
// The compiler and AI never supply coordinates. Coordinates are kept only in component state.
import type { GeoPlaceCandidate, GeographicAnchor, ClarificationQuestion } from '@ghostroute/core';
import { useState } from 'react';
import { geoAutocomplete, geoFailureMessage, isUnavailableBody, type GeoPoint, type GeoResult } from '../../api/geoClient';
import { ClarificationQuestionCard, UNMAPPED_ANSWER, type PlaceChoice } from '../../components/ClarificationQuestionCard';
import { AnchorPickerMap } from '../../components/maps/AnchorPickerMap';
import {
  ATTRIBUTION_TEXT,
  NO_KEY_SEARCH_MESSAGE,
  NO_RESULTS_MESSAGE,
  OFFLINE_SEARCH_MESSAGE,
  SEARCH_UNAVAILABLE_MESSAGE,
  SearchBox,
} from '../../components/SearchBox';
import { Button } from '../../components/ui';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { getCurrentFix, POOR_ACCURACY_M, type GeoFix } from '../../geo/geolocationService';
import { useDraft } from '../../store/draftStore';
import type { GeoAutocompleteResponse } from '@ghostroute/core';

export const NO_AREA_NOTE = 'No area chosen. Lookups search everywhere, so results may be far away. Choosing an area is optional.';
export const TOO_SHORT_MESSAGE = 'This landmark is too short to search for. Mark it as unmapped, or confirm the spot with a pin.';
export const UNVERIFIED_LABEL = 'Unverified: not on the map';
export const GPS_DENIED_MESSAGE = 'Location was not allowed or is unavailable. You can still confirm the spot with a pin.';
/** Accuracy recorded for a provider place. The provider gives none, so use the "good enough" ceiling. */
const PROVIDER_ACCURACY_M = POOR_ACCURACY_M;

type SearchFn = (
  input: { text: string; bias?: GeoPoint; countrycode?: string; consent?: boolean },
  signal?: AbortSignal,
) => Promise<GeoResult<GeoAutocompleteResponse>>;

type Lookup =
  | { kind: 'loading' }
  | { kind: 'candidates'; candidates: GeoPlaceCandidate[] }
  | { kind: 'failure'; message: string }
  | { kind: 'unmapped' }
  | { kind: 'provider'; label: string }
  | { kind: 'user-confirmed'; how: 'GPS' | 'pin' };

export interface GeoContextPanelProps {
  /** Test seam. Defaults to the Geo_Proxy client. */
  search?: SearchFn;
  /** Test seam. Defaults to the browser position. */
  getFix?: () => Promise<GeoFix>;
  now?: () => string;
}

/** Candidate labels the card can return must be unique, so a label maps to exactly one candidate. */
export function choicesFor(candidates: readonly GeoPlaceCandidate[]): PlaceChoice[] {
  const seen = new Map<string, number>();
  return candidates.map((c, i) => {
    const n = (seen.get(c.label) ?? 0) + 1;
    seen.set(c.label, n);
    return { id: String(i), label: n > 1 ? `${c.label} (${n})` : c.label, detail: `Type: ${c.placeType}` };
  });
}

function failureText(r: Exclude<GeoResult<never>, { state: 'ok' }>): string {
  switch (r.state) {
    case 'quota-exhausted':
      return SEARCH_UNAVAILABLE_MESSAGE;
    case 'no-key':
      return NO_KEY_SEARCH_MESSAGE;
    case 'offline':
      return OFFLINE_SEARCH_MESSAGE;
    default:
      return geoFailureMessage(r.state, r.state === 'error' ? r.message : undefined);
  }
}

export function GeoContextPanel({ search = geoAutocomplete, getFix = getCurrentFix, now = () => new Date().toISOString() }: GeoContextPanelProps) {
  const { checkpoints, updateCheckpoint } = useDraft();
  const online = useOnlineStatus();
  const [area, setArea] = useState<{ lat: number; lng: number; label?: string } | null>(null);
  const [pinning, setPinning] = useState(false);
  const [lookups, setLookups] = useState<Record<string, Lookup>>({});
  const [pins, setPins] = useState<Record<string, { lat: number; lng: number } | null>>({});
  const [gpsAsk, setGpsAsk] = useState<string | null>(null);

  const setLookup = (cueId: string, l: Lookup | null) =>
    setLookups((prev) => {
      const next = { ...prev };
      if (l) next[cueId] = l;
      else delete next[cueId];
      return next;
    });

  const rows = checkpoints.flatMap((cp, index) => cp.landmarkCues.map((cue) => ({ cp, index, cue })));

  function setCue(index: number, cueId: string, provenance: 'provider' | 'user-confirmed' | 'unresolved', anchor?: GeographicAnchor) {
    const cp = checkpoints[index];
    if (!cp) return;
    updateCheckpoint(index, {
      landmarkCues: cp.landmarkCues.map((c) => (c.id === cueId ? { ...c, provenance } : c)),
      ...(anchor ? { anchor } : {}),
    });
  }

  async function find(cueId: string, description: string) {
    const text = description.trim().slice(0, 200);
    if (text.length < 3) return setLookup(cueId, { kind: 'failure', message: TOO_SHORT_MESSAGE });
    setLookup(cueId, { kind: 'loading' });
    const bias: GeoPoint | undefined = area ? { lat: area.lat, lon: area.lng } : undefined;
    const r = await search({ text, ...(bias ? { bias } : {}) });
    if (r.state !== 'ok') return setLookup(cueId, { kind: 'failure', message: failureText(r) });
    if (isUnavailableBody(r.data)) return setLookup(cueId, { kind: 'failure', message: NO_KEY_SEARCH_MESSAGE });
    if (!('candidates' in r.data) || r.data.candidates.length === 0) {
      return setLookup(cueId, { kind: 'failure', message: NO_RESULTS_MESSAGE });
    }
    setLookup(cueId, { kind: 'candidates', candidates: r.data.candidates });
  }

  function anchorFor(p: { lat: number; lng: number }, source: GeographicAnchor['source'], provenance: 'provider' | 'user-confirmed', accuracyM: number): GeographicAnchor {
    return { lat: p.lat, lng: p.lng, accuracyM: Math.max(accuracyM, 1), capturedAt: now(), source, provenance };
  }

  async function confirmWithGps(index: number, cueId: string) {
    setGpsAsk(null);
    try {
      const fix = await getFix();
      setCue(index, cueId, 'user-confirmed', anchorFor(fix, 'device', 'user-confirmed', fix.accuracyM));
      setLookup(cueId, { kind: 'user-confirmed', how: 'GPS' });
    } catch {
      setLookup(cueId, { kind: 'failure', message: GPS_DENIED_MESSAGE });
    }
  }

  function confirmWithPin(index: number, cueId: string) {
    const p = pins[cueId];
    if (!p) return;
    setCue(index, cueId, 'user-confirmed', anchorFor(p, 'map-pin', 'user-confirmed', PROVIDER_ACCURACY_M));
    setLookup(cueId, { kind: 'user-confirmed', how: 'pin' });
    setPins((prev) => { const next = { ...prev }; delete next[cueId]; return next; });
  }

  function questionFor(cueId: string, description: string): ClarificationQuestion {
    return { id: cueId, text: `Which place is "${description}"?`, targetType: 'LANDMARK', targetId: cueId, status: 'UNRESOLVED' };
  }

  function resolve(index: number, cueId: string, candidates: GeoPlaceCandidate[], answer: string): { ok: true } | { ok: false; message: string } {
    if (answer === UNMAPPED_ANSWER) {
      setCue(index, cueId, 'unresolved');
      setLookup(cueId, { kind: 'unmapped' });
      return { ok: true };
    }
    const i = choicesFor(candidates).findIndex((c) => c.label === answer);
    const picked = i >= 0 ? candidates[i] : undefined;
    if (!picked) return { ok: false, message: 'Pick one of the listed places, or choose "None of these / unmapped".' };
    setCue(index, cueId, 'provider', anchorFor(picked, 'manual', 'provider', PROVIDER_ACCURACY_M));
    setLookup(cueId, { kind: 'provider', label: picked.label });
    return { ok: true };
  }

  return (
    <section aria-labelledby="geo-context-heading" data-testid="geo-context" className="mb-6 rounded-lg border-2 border-inkCharcoal bg-paper p-4 text-inkCharcoal">
      <h2 id="geo-context-heading" className="mb-1 text-xl font-bold">Find your landmarks on a map (optional)</h2>
      <p className="m-0 mb-3 text-base">
        You decide what goes on the map. Choosing an area only helps the search look in the right place. Nothing is placed
        until you pick it.
      </p>

      <div className="mb-4 grid gap-2">
        <p data-testid="area-note" className="m-0 text-base font-semibold">
          {area ? `Area chosen${area.label ? `: ${area.label}` : ''} (used only to rank results).` : NO_AREA_NOTE}
        </p>
        {area ? (
          <div>
            <Button variant="secondary" onClick={() => setArea(null)}>Clear area</Button>
          </div>
        ) : (
          <>
            <SearchBox
              label="Search for the area"
              search={search}
              onConfirm={(c) => setArea({ lat: c.lat, lng: c.lng, label: c.label })}
              onManualPoint={(p) => setArea({ lat: p.lat, lng: p.lng })}
              onRequestMapPin={() => setPinning(true)}
            />
            {pinning ? (
              <AnchorPickerMap label="Pick the area" value={null} onChange={(v) => { setArea(v); setPinning(false); }} />
            ) : null}
          </>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="m-0 text-base">There are no landmarks to look up yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map(({ cp, index, cue }) => {
            const l = lookups[cue.id];
            const unverified = cue.provenance === undefined || cue.provenance === 'unresolved' || cue.provenance === 'ai-extracted';
            return (
              <li key={cue.id} data-testid="geo-landmark" className="flex flex-col gap-2 rounded-md border-2 border-inkCharcoal p-3">
                <p className="m-0 text-base font-semibold">
                  Checkpoint {index + 1}: {cue.description}
                </p>
                <p className="m-0 text-sm" data-testid="landmark-status">
                  {l?.kind === 'provider'
                    ? `Place picked: ${l.label} (from Geoapify, chosen by you)`
                    : l?.kind === 'user-confirmed'
                      ? `Confirmed by you with ${l.how}`
                      : l?.kind === 'unmapped' || (unverified && cp.anchor === undefined)
                        ? UNVERIFIED_LABEL
                        : 'Location set'}
                </p>

                {l?.kind === 'candidates' ? (
                  <ClarificationQuestionCard
                    question={questionFor(cue.id, cue.description)}
                    candidates={choicesFor(l.candidates)}
                    allowUnmapped
                    onResolve={(_id, answer) => resolve(index, cue.id, l.candidates, answer)}
                  />
                ) : null}
                {l?.kind === 'loading' ? <p role="status" className="m-0 text-base">Searching...</p> : null}
                {l?.kind === 'failure' ? <p role="status" className="m-0 text-base font-semibold">Notice: {l.message}</p> : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={!online || l?.kind === 'loading'}
                    onClick={() => void find(cue.id, cue.description)}
                    aria-label={`Find on map: ${cue.description}`}
                  >
                    Find on map
                  </Button>
                  <Button variant="secondary" onClick={() => setGpsAsk(cue.id)} aria-label={`Confirm with GPS: ${cue.description}`}>
                    Confirm with GPS
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setPins((prev) => ({ ...prev, [cue.id]: prev[cue.id] ?? null }))}
                    aria-label={`Confirm with pin: ${cue.description}`}
                  >
                    Confirm with pin
                  </Button>
                </div>
                {!online ? <p className="m-0 text-sm">{OFFLINE_SEARCH_MESSAGE}</p> : null}

                {gpsAsk === cue.id ? (
                  <div role="group" aria-label="Location consent" className="grid gap-2 rounded-md border-2 border-dashed border-inkCharcoal p-3">
                    <p className="m-0 text-base">
                      GhostRoute will read your position once to set this spot. It stays on this device and is not sent to the search service.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => void confirmWithGps(index, cue.id)}>Allow location and use it</Button>
                      <Button variant="ghost" onClick={() => setGpsAsk(null)}>Cancel</Button>
                    </div>
                  </div>
                ) : null}

                {cue.id in pins ? (
                  <div className="grid gap-2">
                    <AnchorPickerMap
                      label={`Pin for ${cue.description}`}
                      value={pins[cue.id] ?? null}
                      onChange={(v) => setPins((prev) => ({ ...prev, [cue.id]: v }))}
                    />
                    <div>
                      <Button
                        disabled={!pins[cue.id]}
                        onClick={() => confirmWithPin(index, cue.id)}
                      >
                        Use this pin
                      </Button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="m-0 mt-3 text-sm">{ATTRIBUTION_TEXT}</p>
    </section>
  );
}
