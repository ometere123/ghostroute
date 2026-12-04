// Journey screen, route /route/:id (Requirements 9.2-9.5, 10.1-10.5, 11.x, 12.1).
//
// Navigation is driven only by the core state machine (`tryTransition`). Every transition is written to
// IndexedDB (`journeyProgress`) before the new state is rendered. Navigation reads only from IndexedDB, so
// advancing never needs the network. Only the current checkpoint is shown, never a future one. The only
// network use is the one-time fetch of a snapshot that is not saved on this device yet, and sending reports.
import {
  availableActions,
  confirmedCount,
  createInitialState,
  tryTransition,
  visibleCheckpointIndex,
  type NavigationAction,
  type NavigationState,
} from '@ghostroute/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { getRoute, isApiError, isNetworkError } from '../../api/client';
import type { MapCheckpointStatus } from '../../components/illustrated/AdventureMap';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { IllustratedLandmark } from '../../components/illustrated/IllustratedLandmark';
import { SatelliteIllustration } from '../../components/illustrated/GeoIllustrations';
import { RouteMapPanel } from '../../components/maps/RouteMapPanel';
import { Badge, Button, Card, Skeleton, Spinner } from '../../components/ui';
import type { GeoFix } from '../../geo/geolocationService';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { clearJourney, getJourney, journeyFromState, saveJourney, stateFromJourney } from '../../idb/journeys';
import { listAllReports } from '../../idb/pendingReports';
import { getRecipientCredential, saveRecipientCredential } from '../../idb/recipientCredentials';
import { saveRoute } from '../../idb/routes';
import { GpsAssistPanel } from './GpsAssistPanel';
import { JourneyCompleteScreen } from './JourneyCompleteScreen';
import { loadSavedRoute, type LoadedRoute } from './loadSavedRoute';
import { ProgressIndicator } from './ProgressIndicator';
import { RecoveryView } from './RecoveryView';
import { ReportModal } from './ReportModal';
import {
  getRecipientToken,
  rememberRecipientToken,
  resolveRecipientToken,
  stripTokenFromAddressBar,
} from './sessionToken';

export const SAVE_FIRST_MESSAGE = 'Save this route to your device first';
export const REVOKED_MESSAGE = 'This route has been revoked by its author. You can no longer start or resume it.';

type Load =
  | { kind: 'loading' }
  | { kind: 'missing'; fetching: boolean; error?: string }
  | { kind: 'failed' }
  | { kind: 'ready'; saved: LoadedRoute };

interface JourneyIdentity {
  id: string;
  createdAt: string;
}

function formatSavedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function JourneyScreen() {
  const { id: routeId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const online = useOnlineStatus();
  const urlToken = useRef<string | null>(searchParams.get('token'));

  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [reloadTick, setReloadTick] = useState(0);
  const [nav, setNav] = useState<NavigationState | null>(null);
  const [reported, setReported] = useState<ReadonlySet<number>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [gpsOn, setGpsOn] = useState(false); // off by default; GPS only ever hints, never confirms
  const [fix, setFix] = useState<GeoFix | null>(null);
  const identity = useRef<JourneyIdentity | null>(null);
  const busy = useRef(false);
  const fetchedOnce = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Keep the share token in memory for this session, then remove it from the address bar (security.md).
  // It is stored on the device only after the link has worked (see the fetch below). With no token in the
  // URL (a reload, or opened from Saved routes), use the one stored on this device.
  const [deviceToken, setDeviceToken] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (urlToken.current && routeId) rememberRecipientToken(routeId, urlToken.current);
    stripTokenFromAddressBar();
    let cancelled = false;
    void resolveRecipientToken(routeId).then((t) => {
      if (!cancelled) setDeviceToken(t);
    });
    return () => {
      cancelled = true;
    };
  }, [routeId]);

  // Load the saved snapshot, any persisted journey, and which checkpoints were reported.
  useEffect(() => {
    let cancelled = false;
    setLoad({ kind: 'loading' });
    setNav(null);
    identity.current = null;
    void (async () => {
      try {
        const saved = await loadSavedRoute(routeId);
        if (cancelled) return;
        if (!saved) {
          setLoad({
            kind: 'missing',
            fetching: false,
            ...(fetchedOnce.current ? { error: 'Could not save this route to your device. Please try again.' } : {}),
          });
          return;
        }
        // Opened from a share link for a route that is already saved: keep the newest link's token, so a
        // rotated link works. Only the credential changes; the saved snapshot and journey are untouched.
        const linkToken = urlToken.current;
        if (linkToken) {
          try {
            const stored = await getRecipientCredential(routeId);
            if (stored?.token !== linkToken) await saveRecipientCredential(routeId, linkToken, new Date().toISOString());
          } catch {
            /* the session still uses the link's token from memory */
          }
        }
        if (cancelled) return;
        const total = saved.snapshot.checkpoints.length;
        const journey = await getJourney(routeId);
        let state = createInitialState(total);
        let reset = false;
        if (journey) {
          const restored =
            journey.routeVersion === saved.snapshot.version ? stateFromJourney(journey, total) : null;
          if (restored) {
            state = restored;
            identity.current = { id: journey.id, createdAt: journey.createdAt };
          } else {
            reset = true;
          }
        }
        const reports = await listAllReports(routeId);
        if (cancelled) return;
        setReported(new Set(reports.filter((r) => r.report.routeVersion === saved.snapshot.version).map((r) => r.report.checkpointIndex)));
        setNotice(reset ? 'This route was updated, so your earlier progress on it was reset.' : null);
        setNav(state);
        setLoad({ kind: 'ready', saved });
      } catch {
        if (!cancelled) setLoad({ kind: 'failed' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routeId, reloadTick]);

  // Not saved yet: with a share token and a connection, fetch the snapshot once and save it on this device.
  const missing = load.kind === 'missing';
  const fetching = load.kind === 'missing' && load.fetching;
  const fetchError = load.kind === 'missing' ? load.error : undefined;
  const token = urlToken.current ?? getRecipientToken(routeId) ?? null;
  const canFetch = missing && !fetching && fetchError === undefined && token !== null && online;
  useEffect(() => {
    if (!canFetch || token === null) return;
    fetchedOnce.current = true;
    setLoad({ kind: 'missing', fetching: true });
    void (async () => {
      try {
        const res = await getRoute(routeId, token);
        const nowIso = new Date().toISOString();
        await saveRoute(res.route, { serverCheckedAt: nowIso });
        // Keep the capability on this device so queued reports can sync after a reload.
        try {
          await saveRecipientCredential(routeId, token, nowIso);
        } catch {
          /* the route is saved; reports sent now still work, but they may not sync after a reload */
        }
        setDeviceToken(token);
        if (mounted.current) setReloadTick((n) => n + 1);
      } catch (e) {
        if (!mounted.current) return;
        const message =
          isApiError(e) && (e.status === 403 || e.status === 404)
            ? 'This link is not valid any more. Ask the person who shared it for a new one.'
            : isNetworkError(e)
              ? 'Could not reach the server. Check your connection and try again.'
              : 'Could not save this route to your device. Please try again.';
        setLoad({ kind: 'missing', fetching: false, error: message });
      }
    })();
  }, [canFetch, routeId, token]);

  const persist = useCallback(
    async (state: NavigationState, routeVersion: number): Promise<void> => {
      if (state.status === 'IDLE') return;
      const now = new Date().toISOString();
      const existing = identity.current;
      const meta = { id: existing?.id ?? globalThis.crypto.randomUUID(), createdAt: existing?.createdAt ?? now };
      identity.current = meta;
      try {
        await saveJourney(journeyFromState(state, { ...meta, routeId, routeVersion, now }));
        setSaveWarning(false);
      } catch {
        // Navigation is not blocked by a storage failure (design: error handling), but say so.
        setSaveWarning(true);
      }
    },
    [routeId],
  );

  /** Applies actions in order, writing each resulting state to IndexedDB, then renders the final one. */
  const run = useCallback(
    async (actions: NavigationAction['type'][], saved: LoadedRoute): Promise<void> => {
      if (busy.current || !nav) return;
      busy.current = true;
      try {
        let current = nav;
        for (const type of actions) {
          const result = tryTransition(current, { type }, {
            routeId,
            routeVersion: saved.snapshot.version,
            now: new Date().toISOString(),
          });
          if (!result.ok) break;
          current = result.state;
          await persist(current, saved.snapshot.version);
        }
        setNav(current);
      } finally {
        busy.current = false;
      }
    },
    [nav, persist, routeId],
  );

  const restart = useCallback(async (saved: LoadedRoute): Promise<void> => {
    try {
      await clearJourney(routeId);
    } catch {
      setSaveWarning(true);
    }
    identity.current = null;
    setNav(createInitialState(saved.snapshot.checkpoints.length));
  }, [routeId]);

  const onReported = useCallback((index: number) => {
    setReported((prev) => new Set(prev).add(index));
  }, []);

  if (load.kind === 'loading') {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6" aria-busy="true">
        <Spinner label="Loading your route" />
        <Skeleton className="mt-4 h-24 w-full" />
      </div>
    );
  }

  if (load.kind === 'failed') {
    return (
      <Shell>
        <Card tone="sunshine" role="alert">
          <p className="text-lg font-semibold">We could not read your saved routes on this device.</p>
          <Button className="mt-3" onClick={() => setReloadTick((n) => n + 1)}>
            Try again
          </Button>
        </Card>
      </Shell>
    );
  }

  if (load.kind === 'missing') {
    return (
      <Shell>
        <h1 className="text-2xl font-bold">{SAVE_FIRST_MESSAGE}</h1>
        {load.fetching ? (
          <p className="mt-3 flex items-center gap-2 text-lg" role="status">
            <Spinner decorative /> Saving this route to your device…
          </p>
        ) : (
          <>
            <p className="mt-3 text-lg">
              {token !== null && !online
                ? 'You are offline. Reconnect, then open the share link again to save this route.'
                : token === null
                  ? 'Open the share link while you are online to save the route for offline use.'
                  : 'The route is not on this device yet.'}
            </p>
            {load.error ? (
              <Card tone="sunshine" role="alert" className="mt-3">
                <p className="text-lg font-semibold">{load.error}</p>
                {token !== null ? (
                  <Button className="mt-3" onClick={() => setLoad({ kind: 'missing', fetching: false })}>
                    Try again
                  </Button>
                ) : null}
              </Card>
            ) : null}
            <p className="mt-4">
              <Link className="font-semibold underline" to="/saved">
                Go to saved routes
              </Link>
            </p>
          </>
        )}
      </Shell>
    );
  }

  const { saved } = load;
  const { snapshot } = saved;
  const total = snapshot.checkpoints.length;
  const state = nav ?? createInitialState(total);

  const provenance = (
    <p className="text-base text-inkCharcoal" data-testid="provenance">
      Version {snapshot.version} · saved on this device {formatSavedAt(saved.savedAt)}
    </p>
  );

  if (saved.revoked) {
    return (
      <Shell>
        <h1 className="text-2xl font-bold">{snapshot.name}</h1>
        {provenance}
        <Card tone="sunshine" role="alert" className="mt-4" data-testid="revoked-panel">
          <Badge status="blocked">Route Revoked</Badge>
          <p className="mt-2 text-lg font-semibold">{REVOKED_MESSAGE}</p>
        </Card>
        <p className="mt-4">
          <Link className="font-semibold underline" to="/saved">
            Back to saved routes
          </Link>
        </p>
      </Shell>
    );
  }

  if (state.status === 'COMPLETE') {
    return (
      <JourneyCompleteScreen
        routeName={snapshot.name}
        routeVersion={snapshot.version}
        totalCheckpoints={total}
        recoveryCount={state.recoveryEvents.length}
        onRestart={() => void restart(saved)}
      />
    );
  }

  const actions = availableActions(state);
  const index = visibleCheckpointIndex(state) ?? state.currentCheckpointIndex;
  const checkpoint = snapshot.checkpoints[index];
  const statuses: MapCheckpointStatus[] = [];
  for (let i = 0; i <= index; i += 1) {
    if (reported.has(i)) statuses.push('reported');
    else if (i < index) statuses.push('confirmed');
    else if (state.status === 'UNCERTAIN') statuses.push('uncertain');
    else if (state.status === 'CHECKPOINT_CONFIRMED') statuses.push('confirmed');
    else statuses.push('current');
  }

  return (
    <Shell>
      <h1 className="text-2xl font-bold">{snapshot.name}</h1>
      {provenance}
      {!online ? (
        <p className="mt-1 text-base font-semibold" data-testid="offline-note">
          Offline. Your progress is saved on this device.
        </p>
      ) : null}
      {notice ? (
        <Card tone="sunshine" role="status" className="mt-3">
          {notice}
        </Card>
      ) : null}
      {saveWarning ? (
        <Card tone="sunshine" role="alert" className="mt-3" data-testid="save-warning">
          We could not save your progress on this device. You can keep going, but it may not be there if you reload.
        </Card>
      ) : null}

      <div className="mt-4">
        <ProgressIndicator confirmed={confirmedCount(state)} total={total} />
      </div>

      {state.status === 'IDLE' ? (
        <Card className="mt-4" data-testid="start-panel">
          <h2 className="font-display text-2xl font-bold">Ready to start?</h2>
          <p className="mt-2 text-lg">
            When you are at the starting point of the route, press Start. You will see one checkpoint at a time.
          </p>
          <Button className="mt-4" size="lg" fullWidth onClick={() => void run(['START'], saved)}>
            Start
          </Button>
        </Card>
      ) : checkpoint ? (
        <>
          <Card className="mt-4" data-testid="checkpoint-card">
            <p className="font-display text-base font-semibold">
              Checkpoint {index + 1} of {total}
            </p>
            <p className="mt-2 whitespace-pre-wrap break-words text-xl font-semibold leading-snug" data-testid="checkpoint-instruction">
              {checkpoint.instruction}
            </p>
            <ul className="mt-4 flex flex-col gap-3" aria-label="Landmarks to look for">
              {checkpoint.landmarkCues.map((cue) => (
                <li key={cue.id} className="flex items-center gap-3 text-lg">
                  <IllustratedLandmark text={cue.description} size={44} decorative className="shrink-0" />
                  <span className="break-words">{cue.description}</span>
                </li>
              ))}
            </ul>
            {reported.has(index) ? (
              <div className="mt-4">
                <GhostCheckpoint variant="reported" label="You reported this step" />
              </div>
            ) : null}
          </Card>

          {state.status === 'ACTIVE' ? (
            <div className="mt-4 flex flex-col gap-3">
              <Button size="lg" fullWidth onClick={() => void run(['CONFIRM', 'ADVANCE'], saved)} disabled={!actions.includes('CONFIRM')}>
                I&apos;m here
              </Button>
              <Button size="lg" variant="secondary" fullWidth onClick={() => void run(['REPORT_UNCERTAIN'], saved)}>
                I can&apos;t find it
              </Button>
            </div>
          ) : null}

          <div className="mt-4">
            <label className={`flex min-h-touch cursor-pointer items-center gap-3 rounded-lg border-2 border-inkCharcoal p-3 text-lg font-semibold shadow-sticker-sm ${gpsOn ? 'bg-oceanBlue-tint' : 'bg-paper'}`}>
              <SatelliteIllustration size={40} />
              <span className="min-w-0 flex-1">Turn on GPS assist</span>
              <input
                type="checkbox"
                className="h-7 w-7 shrink-0 accent-inkCharcoal"
                checked={gpsOn}
                onChange={(e) => setGpsOn(e.target.checked)}
                data-testid="gps-toggle"
              />
            </label>
            <p className="mt-1 text-sm">Optional. Your location stays on this device and never confirms a step.</p>
          </div>
          {gpsOn && state.status === 'ACTIVE' ? (
            <GpsAssistPanel
              navState={state}
              anchor={checkpoint.anchor}
              cueText={checkpoint.landmarkCues[0]?.description}
              onFix={setFix}
            />
          ) : null}
          {state.status === 'UNCERTAIN' ? (
            <div className="mt-4">
              <RecoveryView
                checkpoint={checkpoint}
                onConfirm={() => void run(['CONFIRM', 'ADVANCE'], saved)}
                onBack={() => void run(['BACK'], saved)}
              />
            </div>
          ) : null}

          {state.status === 'CHECKPOINT_CONFIRMED' ? (
            <div className="mt-4">
              <p className="mb-2 text-lg font-semibold">Arrival confirmed.</p>
              <Button size="lg" fullWidth onClick={() => void run(['ADVANCE'], saved)}>
                Continue
              </Button>
            </div>
          ) : null}

          <div className="mt-4">
            <Button variant="secondary" className="min-h-[44px]" onClick={() => setReportOpen(true)}>
              Report a problem
            </Button>
          </div>

          <div className="mt-6">
            <RouteMapPanel
              routeId={snapshot.id}
              routedPath={snapshot.routedPath ?? null}
              checkpoints={snapshot.checkpoints}
              statuses={statuses}
              currentIndex={index}
              mode="traveler"
              hideFuture
              currentFix={gpsOn && state.status === 'ACTIVE' ? fix : null}
            />
          </div>

          <ReportModal
            open={reportOpen}
            onClose={() => setReportOpen(false)}
            routeId={routeId}
            routeVersion={snapshot.version}
            checkpointIndex={index}
            recipientToken={getRecipientToken(routeId) ?? deviceToken}
            online={online}
            onReported={onReported}
          />
        </>
      ) : null}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-3xl px-4 py-6 text-inkCharcoal">{children}</div>;
}
