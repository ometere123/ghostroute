// Saved routes page (task 30, Requirements 15.1 to 15.4, 16.1 to 16.4). Route: /saved.
//
// Reads only from IndexedDB, so it works offline. Each entry shows the saved name and version, a sync
// status, the journey status, "Route Updated" / "Route Revoked" badges, and when the copy was last checked.
// It never says a route is verified: "Synced" only means no reports are waiting, and a copy that has not
// been checked for a day carries a "not checked recently" warning.
//
// Navigation target for Open, Resume and Restart is /route/:routeId, where the journey screen resumes from
// IndexedDB. Restart and Delete ask for confirmation first.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getRoute as apiGetRoute, isApiError, isNetworkError } from '../../api/client';
import { Button, Dialog } from '../../components/ui';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { isStorageError } from '../../idb/db';
import type { StoredJourney } from '../../idb/db';
import { getJourney, clearJourney } from '../../idb/journeys';
import { listPendingReports } from '../../idb/pendingReports';
import { getRecipientCredential } from '../../idb/recipientCredentials';
import { deleteRoute, getAllRoutes, saveRoute } from '../../idb/routes';
import type { SavedRouteRecord } from '../../idb/routes';
import { refreshSyncCounts, retryFailedReports } from '../../idb/syncManager';
import { useSyncStatus } from '../../hooks/useSyncManager';
import { buildSavedRouteEntry, STALE_AFTER_MS } from './savedRouteModel';
import { SavedRoutesLoading, SavedRoutesView } from './SavedRoutesView';

export const LOAD_ERROR_MESSAGE = 'Could not read the routes saved on this device.';

interface LoadedRoute {
  record: SavedRouteRecord;
  journey: StoredJourney | undefined;
  pendingReportCount: number;
}

type Pending = { kind: 'restart' | 'delete' | 'update'; routeId: string } | null;

export interface SavedRoutesPageProps {
  /** Clock for the "not checked recently" rule. Defaults to the real time. */
  now?: () => Date;
  staleAfterMs?: number;
  /** Fetches a route with the stored recipient credential. Defaults to the API client. Tests pass a real-API client. */
  fetchRoute?: typeof apiGetRoute;
}

async function loadAll(): Promise<LoadedRoute[]> {
  const records = await getAllRoutes();
  return Promise.all(
    records.map(async (record) => {
      const routeId = record.snapshot.id;
      const [journey, pending] = await Promise.all([getJourney(routeId), listPendingReports(routeId)]);
      return { record, journey, pendingReportCount: pending.length };
    }),
  );
}

export function SavedRoutesPage({ now = () => new Date(), staleAfterMs = STALE_AFTER_MS, fetchRoute = apiGetRoute }: SavedRoutesPageProps = {}) {
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const [loaded, setLoaded] = useState<LoadedRoute[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const { failed: failedCount } = useSyncStatus();

  const reload = useCallback(async () => {
    try {
      setLoaded(await loadAll());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void refreshSyncCounts();
    loadAll().then(
      (rows) => {
        if (!cancelled) setLoaded(rows);
      },
      () => {
        if (!cancelled) setLoadError(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const current = now();
  const entries = (loaded ?? []).map((row) => buildSavedRouteEntry({ ...row, online, now: current, staleAfterMs }));

  const pendingName = pending ? entries.find((e) => e.routeId === pending.routeId)?.name : undefined;

  const retryFailed = async () => {
    setRetrying(true);
    try {
      await retryFailedReports();
      await reload();
    } finally {
      setRetrying(false);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setActionError(null);
    try {
      if (pending.kind === 'delete') {
        await deleteRoute(pending.routeId);
        void refreshSyncCounts();
        setPending(null);
        await reload();
      } else if (pending.kind === 'update') {
        // Explicit, traveler-requested replacement. The snapshot changes only after the new version is
        // downloaded and valid; on any failure nothing is changed and the old journey stays resumable.
        const id = pending.routeId;
        const credential = await getRecipientCredential(id);
        if (!credential) {
          setActionError('This device has no saved link for this route. Open the share link again to download the new version.');
          setPending(null);
          return;
        }
        let res;
        try {
          res = await fetchRoute(id, credential.token);
        } catch (e) {
          setActionError(
            isNetworkError(e)
              ? 'Could not reach the server. Connect to the internet to download the new version. Nothing was changed.'
              : isApiError(e) && e.status === 403
                ? 'This link is not valid any more. The route may have been revoked. Nothing was changed.'
                : 'Could not download the new version. Nothing was changed.',
          );
          setPending(null);
          return;
        }
        await saveRoute(res.route, { serverCheckedAt: new Date().toISOString() });
        await clearJourney(id);
        setPending(null);
        navigate(`/route/${id}`);
      } else {
        await clearJourney(pending.routeId);
        const id = pending.routeId;
        setPending(null);
        navigate(`/route/${id}`);
      }
    } catch (e) {
      setActionError(isStorageError(e) ? e.message : 'Something went wrong. Nothing was changed.');
      setPending(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-4 text-3xl font-extrabold text-inkCharcoal">Saved routes</h1>

      {actionError ? (
        <p role="alert" className="mb-4 font-semibold text-coral-ink">
          {actionError}
        </p>
      ) : null}

      {loadError ? (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className="text-lg font-semibold text-inkCharcoal">{LOAD_ERROR_MESSAGE}</p>
          <Button variant="secondary" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : loaded === null ? (
        <SavedRoutesLoading />
      ) : (
        <SavedRoutesView
          entries={entries}
          online={online}
          failedCount={failedCount}
          retrying={retrying}
          onRetryFailed={() => void retryFailed()}
          onOpen={(id) => navigate(`/route/${id}`)}
          onResume={(id) => navigate(`/route/${id}`)}
          onRestart={(id) => setPending({ kind: 'restart', routeId: id })}
          onRestartWithUpdate={(id) => setPending({ kind: 'update', routeId: id })}
          onDelete={(id) => setPending({ kind: 'delete', routeId: id })}
        />
      )}

      <Dialog
        open={pending !== null}
        onClose={() => (busy ? undefined : setPending(null))}
        title={
          pending?.kind === 'delete'
            ? 'Delete this saved route?'
            : pending?.kind === 'update'
              ? 'Restart with the new version?'
              : 'Restart this route?'
        }
        description={
          pending?.kind === 'delete'
            ? `${pendingName ?? 'This route'} will be removed from this device, together with your progress and any reports not yet sent. This cannot be undone.`
            : pending?.kind === 'update'
              ? `The author published a new version of ${pendingName ?? 'this route'}. It will be downloaded and replace the copy on this device. Your progress on the old version will be cleared and you will start again from the first checkpoint.`
              : `Your progress on ${pendingName ?? 'this route'} will be cleared and you will start again from the first checkpoint.`
        }
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setPending(null)}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void confirm()}>
              {pending?.kind === 'delete' ? 'Delete route' : pending?.kind === 'update' ? 'Download and restart' : 'Restart route'}
            </Button>
          </>
        }
      />
    </div>
  );
}
