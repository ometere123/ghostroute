// <SearchBox /> : place search for the Home_Map (geo-discovery 6.3).
//
// Flow: type 3+ characters (250 ms debounce) -> results list -> the user PICKS one (click, or arrow keys then Enter)
// -> `onPreview(candidate)` so the caller can centre the map on it -> the user presses "Confirm place" ->
// `onConfirm(candidate)`. Nothing is ever picked or confirmed automatically, not even for exactly one result.
// Arrow keys only move the highlight; Enter or a click picks.
//
// Failure states each have their own copy, typed text is kept, and the manual map pin / typed coordinates
// fallback is always offered. Coordinates in `bias` are only a hint; a device position needs `consent`
// (the geo client drops it otherwise). Nothing here stores coordinates.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { geoAutocomplete, geoFailureMessage, isUnavailableBody, type GeoPoint, type GeoResult } from '../api/geoClient';
import { createSearchDebouncer } from '../geo/searchDebounce';
import { parseCoordinates } from './maps/AnchorPickerMap';
import type { LatLng } from './maps/types';
import { Button, Input } from './ui';
import type { GeoAutocompleteResponse, GeoPlaceCandidate } from '@ghostroute/core';

export const ATTRIBUTION_TEXT = 'Powered by Geoapify';
export const NO_RESULTS_MESSAGE = 'No places found for that text. Check the spelling, try fewer words, or drop a pin on the map.';
export const SEARCH_UNAVAILABLE_MESSAGE = 'Search and routing unavailable today';
export const NO_KEY_SEARCH_MESSAGE = 'Place search is not set up on this server. You can still drop a pin or type coordinates.';
export const OFFLINE_SEARCH_MESSAGE = 'You are offline, so search is paused. You can still drop a pin or type coordinates.';
export const COORDINATE_ERROR = 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.';

type SearchFn = (
  input: { text: string; bias?: GeoPoint; countrycode?: string; consent?: boolean },
  signal?: AbortSignal,
) => Promise<GeoResult<GeoAutocompleteResponse>>;

export type SearchStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'results'; candidates: GeoPlaceCandidate[] }
  | { kind: 'empty' }
  | { kind: 'failure'; message: string; code: string };

export interface SearchBoxProps {
  /** Centre the map on this candidate. Called when the user picks one, never before. */
  onPreview?(candidate: GeoPlaceCandidate): void;
  /** The user pressed "Confirm place" for the picked candidate. */
  onConfirm(candidate: GeoPlaceCandidate): void;
  /** Typed coordinates (validated). */
  onManualPoint?(p: LatLng): void;
  /** Ask the host to switch the map to pin-drop mode. */
  onRequestMapPin?(): void;
  /** Bias point: the consented position, otherwise the Home_Map centre. */
  bias?: GeoPoint;
  consent?: boolean;
  /** Test seam. Defaults to the Geo_Proxy client. */
  search?: SearchFn;
  /** Test seam. Defaults to navigator.onLine plus online/offline events. */
  offline?: boolean;
  label?: string;
}

function useOnline(override?: boolean): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return override === undefined ? online : !override;
}

export interface SearchResultListProps {
  candidates: readonly GeoPlaceCandidate[];
  /** Index the user picked, or null. Never defaulted. */
  pickedIndex: number | null;
  /** Keyboard highlight only (not a pick). -1 = none. */
  activeIndex: number;
  listId: string;
  label: string;
  onPick(index: number): void;
}

/** Presentational listbox. It selects nothing by itself. */
export function SearchResultList({ candidates, pickedIndex, activeIndex, listId, label, onPick }: SearchResultListProps) {
  return (
    <ul id={listId} role="listbox" aria-label={label} className="m-0 grid list-none gap-2 p-0">
      {candidates.map((c, i) => {
        const picked = pickedIndex === i;
        return (
          <li
            key={`${i}-${c.lat}-${c.lng}`}
            id={`${listId}-opt-${i}`}
            role="option"
            aria-selected={picked}
            tabIndex={-1}
            onClick={() => onPick(i)}
            className={`min-h-touch cursor-pointer rounded-md border-2 border-inkCharcoal px-3 py-2 text-base text-inkCharcoal ${
              picked ? 'bg-sunshine-tint' : 'bg-paper'
            } ${activeIndex === i ? 'shadow-focus' : ''}`}
          >
            <span className="block font-semibold">{c.label}</span>
            <span className="block text-sm">Type: {c.placeType}{picked ? ' (picked)' : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function SearchBox({
  onPreview,
  onConfirm,
  onManualPoint,
  onRequestMapPin,
  bias,
  consent,
  search = geoAutocomplete,
  offline,
  label = 'Search for a place',
}: SearchBoxProps) {
  const uid = useId();
  const listId = `${uid}-results`;
  const online = useOnline(offline);
  const [text, setText] = useState('');
  const [country, setCountry] = useState('');
  const [status, setStatus] = useState<SearchStatus>({ kind: 'idle' });
  const [picked, setPicked] = useState<number | null>(null);
  const [active, setActive] = useState(-1);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [coordError, setCoordError] = useState<string | null>(null);
  const seq = useRef(0);
  const live = useRef({ search, bias, consent, country });
  live.current = { search, bias, consent, country };

  const debouncer = useMemo(
    () =>
      createSearchDebouncer(async (q) => {
        const mine = ++seq.current;
        setStatus({ kind: 'loading' });
        const cur = live.current;
        const cc = /^[a-zA-Z]{2}$/.test(cur.country.trim()) ? cur.country.trim() : undefined;
        const r = await cur.search({
          text: q,
          ...(cur.bias ? { bias: cur.bias } : {}),
          ...(cc ? { countrycode: cc } : {}),
          ...(cur.consent !== undefined ? { consent: cur.consent } : {}),
        });
        if (mine !== seq.current) return;
        setPicked(null);
        setActive(-1);
        if (r.state === 'ok') {
          if (isUnavailableBody(r.data)) setStatus({ kind: 'failure', code: 'no-key', message: NO_KEY_SEARCH_MESSAGE });
          else if ('candidates' in r.data && r.data.candidates.length > 0) setStatus({ kind: 'results', candidates: r.data.candidates });
          else setStatus({ kind: 'empty' });
          return;
        }
        const message =
          r.state === 'quota-exhausted'
            ? SEARCH_UNAVAILABLE_MESSAGE
            : r.state === 'no-key'
              ? NO_KEY_SEARCH_MESSAGE
              : r.state === 'offline'
                ? OFFLINE_SEARCH_MESSAGE
                : geoFailureMessage(r.state, r.state === 'error' ? r.message : undefined);
        setStatus({ kind: 'failure', code: r.state, message });
      }),
    [],
  );
  useEffect(() => () => debouncer.cancel(), [debouncer]);

  const onText = (v: string) => {
    setText(v);
    seq.current += 1; // drop any in-flight answer for older text
    setPicked(null);
    setActive(-1);
    if (v.trim().length < 3) setStatus({ kind: 'idle' });
    if (online) debouncer.push(v);
  };

  const candidates = status.kind === 'results' ? status.candidates : [];
  const pick = (i: number) => {
    const c = candidates[i];
    if (!c) return;
    setPicked(i);
    setActive(i);
    onPreview?.(c);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (candidates.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % candidates.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a <= 0 ? candidates.length - 1 : a - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') {
      setActive(-1);
    }
  };

  const submitCoords = (e: FormEvent) => {
    e.preventDefault();
    const p = parseCoordinates(lat, lng);
    if (!p) {
      setCoordError(COORDINATE_ERROR);
      return;
    }
    setCoordError(null);
    onManualPoint?.(p);
  };

  const pickedCandidate = picked !== null ? candidates[picked] : undefined;
  const statusText =
    status.kind === 'loading'
      ? 'Searching...'
      : status.kind === 'empty'
        ? NO_RESULTS_MESSAGE
        : status.kind === 'failure'
          ? status.message
          : !online
            ? OFFLINE_SEARCH_MESSAGE
            : '';

  return (
    <section aria-label="Place search" className="grid gap-3">
      <Input
        label={label}
        type="search"
        role="combobox"
        aria-expanded={candidates.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 && candidates.length > 0 ? `${listId}-opt-${active}` : undefined}
        autoComplete="off"
        value={text}
        disabled={!online}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={onKey}
        description="Type at least 3 characters. Then pick a result and press Confirm place."
      />
      <Input
        label="Country filter (optional, 2 letters, for example ng)"
        value={country}
        maxLength={2}
        disabled={!online}
        onChange={(e) => setCountry(e.target.value)}
        wrapperClassName="max-w-xs"
      />
      <p role="status" aria-live="polite" className={statusText ? 'm-0 text-base font-semibold text-inkCharcoal' : 'sr-only'}>
        {statusText ? (status.kind === 'failure' || !online ? 'Notice: ' : '') + statusText : ''}
      </p>
      {candidates.length > 0 ? (
        <SearchResultList
          candidates={candidates}
          pickedIndex={picked}
          activeIndex={active}
          listId={listId}
          label="Place results"
          onPick={pick}
        />
      ) : null}
      {candidates.length > 0 ? (
        <Button disabled={!pickedCandidate} onClick={() => pickedCandidate && onConfirm(pickedCandidate)}>
          Confirm place
        </Button>
      ) : null}
      <div className="grid gap-2 border-t-2 border-inkCharcoal pt-3">
        <p className="m-0 text-base font-semibold">No luck? Set the place yourself.</p>
        {onRequestMapPin ? (
          <Button variant="secondary" onClick={onRequestMapPin}>
            Drop a pin on the map
          </Button>
        ) : null}
        <form onSubmit={submitCoords} noValidate className="grid gap-2 sm:grid-cols-2" aria-label="Type coordinates">
          <Input label="Latitude" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
          <Input label="Longitude" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
          {coordError ? (
            <p role="alert" className="m-0 text-base font-semibold text-coral-ink sm:col-span-2">
              {coordError}
            </p>
          ) : null}
          <Button type="submit" variant="secondary" className="sm:col-span-2">
            Use these coordinates
          </Button>
        </form>
      </div>
      <p className="m-0 text-sm text-inkCharcoal">{ATTRIBUTION_TEXT}</p>
    </section>
  );
}
