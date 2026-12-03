// Task 39: the compile -> clarify -> execute -> repair lifecycle, end to end against the REAL API.
//
// Two devices are simulated with separate state:
//   * Author device: the real web API client plus an in-memory author credential store. It never touches the
//     traveler's IndexedDB database ('ghostroute'); the real author store ('ghostroute-credentials') is checked
//     to stay empty.
//   * Traveler device: the real screens (JourneyScreen, SavedRoutesPage, ReportModal), idb/* and the sync
//     manager, using only IndexedDB ('ghostroute') and a RECIPIENT token.
// Navigation goes offline by making navigator.onLine false; every fetch is logged so the test can prove that
// nothing is sent while offline and that sync sends each report exactly once.
// Test data is synthetic. Tokens are never printed.
import { RECOVERY_FALLBACK_MESSAGE, type Checkpoint } from '@ghostroute/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError, newIdempotencyKey, type ApiClient } from '../../apps/web/src/api/client';
import { AuthorRouteManager, type CredentialStore } from '../../apps/web/src/flows/author/AuthorRouteManager';
import { parseShareUrl } from '../../apps/web/src/flows/home/shareUrl';
import { JourneyScreen, REVOKED_MESSAGE } from '../../apps/web/src/flows/navigate/JourneyScreen';
import { REPORT_QUEUED_MESSAGE } from '../../apps/web/src/flows/navigate/ReportModal';
import { SavedRoutesPage } from '../../apps/web/src/flows/saved/SavedRoutesPage';
import { instructionFieldId } from '../../apps/web/src/flows/editor/CheckpointItem';
import { __wipeDbForTests, openGhostRouteDb } from '../../apps/web/src/idb/db';
import { getJourney } from '../../apps/web/src/idb/journeys';
import { enqueueReport, listAllReports, listFailedReports, listPendingReports } from '../../apps/web/src/idb/pendingReports';
import { getRecipientCredential } from '../../apps/web/src/idb/recipientCredentials';
import { getRoute as getSavedRoute } from '../../apps/web/src/idb/routes';
import {
  __resetSyncStateForTests,
  getSyncStatus,
  refreshSavedRouteStatus,
  startSyncManager,
  syncNow,
  syncPendingReports,
} from '../../apps/web/src/idb/syncManager';
import { getAuthorCredential, listAuthorCredentials, type AuthorCredential } from '../../apps/web/src/store/authorCredentials';
import { makeClient, routeBaseUrlFetch, startTestApi, type TestApi } from './harness';

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const cp = (n: number, instruction: string, cue: string, recovery?: string): Checkpoint => ({
  id: uuid(100 + n),
  instruction,
  landmarkCues: [{ id: uuid(200 + n), description: cue }],
  ...(recovery ? { recoveryInstructions: recovery } : {}),
});
const V1: Checkpoint[] = [
  cp(1, 'Start at the blue gate', 'Blue gate', 'Ask the vendor at the kiosk'),
  cp(2, 'Walk to the red kiosk', 'Red kiosk'),
  cp(3, 'Stop at the green door', 'Green door'),
];
const V2_CP2_TEXT = 'Walk to the new yellow kiosk';

// ---------------------------------------------------------------------------------------------------
// Harness state

let api: TestApi;
let restoreFetch: () => void;
let onLine = true;
const fetchLog: { method: string; path: string }[] = [];
const posts = () => fetchLog.filter((f) => f.method === 'POST' && /\/reports$/.test(f.path));

let client: ApiClient;
let routeId = '';
let authorToken = '';
let recipientToken = '';
let rev1 = 0;

// The author device keeps its credential here, not in the traveler's database.
let authorCredential: AuthorCredential | undefined;
const authorStore: CredentialStore = {
  get: async () => authorCredential,
  save: async (c) => {
    authorCredential = c;
  },
  remove: async () => {
    authorCredential = undefined;
  },
};

beforeAll(async () => {
  api = await startTestApi();
  restoreFetch = routeBaseUrlFetch(api.baseUrl);
  const routed = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, api.baseUrl);
    fetchLog.push({ method: init?.method ?? 'GET', path: url.pathname });
    return routed(input, init);
  }) as typeof fetch;
  client = makeClient(api.baseUrl);
  await __wipeDbForTests();
  __resetSyncStateForTests();
  vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine);
});
afterAll(async () => {
  vi.restoreAllMocks();
  restoreFetch();
  await __wipeDbForTests();
  await api.close();
});
afterEach(cleanup);

const setOnline = (value: boolean) => {
  onLine = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
};

const journey = (initial: string) => (
  <MemoryRouter initialEntries={[initial]}>
    <Routes>
      <Route path="/route/:id" element={<JourneyScreen />} />
      <Route path="/saved" element={<p>saved page</p>} />
    </Routes>
  </MemoryRouter>
);

const instruction = () => screen.getByTestId('checkpoint-instruction').textContent;

describe('compile -> clarify -> execute -> repair lifecycle against the real API', () => {
  it('1. author publishes a route (author token and recipient link are returned once)', async () => {
    const res = await client.createRoute({ name: 'Market road', checkpoints: V1 }, newIdempotencyKey());
    routeId = res.routeId;
    authorToken = res.token;
    const link = parseShareUrl(res.shareUrl);
    expect(link?.routeId).toBe(routeId);
    recipientToken = link?.token ?? '';
    expect(recipientToken).toHaveLength(43);
    expect(authorToken).not.toBe(recipientToken);
    authorCredential = {
      routeId,
      authorToken,
      shareUrl: res.shareUrl,
      routeName: 'Market road',
      version: 1,
      createdAt: new Date().toISOString(),
    };
  });

  it('2. traveler opens the share link: the route and the recipient credential are saved on the device', async () => {
    render(journey(`/route/${routeId}?token=${recipientToken}`));
    await screen.findByRole('button', { name: 'Start' }, { timeout: 15_000 });
    const saved = await getSavedRoute(routeId);
    expect(saved?.snapshot.version).toBe(1);
    expect(saved?.snapshot.checkpoints).toHaveLength(3);
    const credential = await getRecipientCredential(routeId);
    expect(credential?.token).toBe(recipientToken);
    expect(credential?.token).not.toBe(authorToken);
  });

  it('3. offline: the journey runs from IndexedDB, UNCERTAIN shows only author text or the fallback, a report is queued and nothing is sent', async () => {
    setOnline(false);
    const callsBefore = fetchLog.length;
    render(journey(`/route/${routeId}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await screen.findByText('Start at the blue gate');
    expect(document.body.textContent).not.toContain('Walk to the red kiosk');
    expect(document.body.textContent).not.toContain('Stop at the green door');

    // UNCERTAIN at checkpoint 1: the author's recovery text, nothing else.
    fireEvent.click(screen.getByRole('button', { name: "I can't find it" }));
    expect((await screen.findByTestId('recovery-text')).textContent).toBe('Ask the vendor at the kiosk');
    fireEvent.click(screen.getByRole('button', { name: 'I found it' }));
    await screen.findByText('Walk to the red kiosk');

    // UNCERTAIN at checkpoint 2: the author wrote no text, so the fixed fallback shows.
    fireEvent.click(screen.getByRole('button', { name: "I can't find it" }));
    expect((await screen.findByTestId('recovery-text')).textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
    expect(document.body.textContent).not.toContain('Stop at the green door');

    // File a MISSING report from the recovery state: queued, not sent.
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Missing Landmark'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send report' }));
    expect((await within(dialog).findByTestId('report-status')).textContent).toBe(REPORT_QUEUED_MESSAGE);

    const pending = await listPendingReports(routeId);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.report).toMatchObject({ type: 'MISSING_LANDMARK', checkpointIndex: 1, routeVersion: 1 });
    const stored = await getJourney(routeId);
    expect(stored).toMatchObject({ navStatus: 'UNCERTAIN', currentCheckpointIndex: 1, routeVersion: 1 });
    expect(stored?.recoveryEvents).toHaveLength(2);
    expect(fetchLog.length).toBe(callsBefore); // no request of any kind while offline
    expect(api.raw.prepare('SELECT COUNT(*) AS n FROM reports').get()).toEqual({ n: 0 });
  });

  it('4. reconnect: two online events sync the report exactly once, and replaying sync does not duplicate it', async () => {
    const stop = startSyncManager(); // the app's default wiring (default API client, real timers)
    try {
      expect(posts()).toHaveLength(0);
      onLine = true;
      act(() => {
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new Event('online'));
      });
      await waitFor(async () => {
        expect(await listPendingReports(routeId)).toHaveLength(0);
        expect(getSyncStatus().syncing).toBe(false);
      });
      expect(posts()).toHaveLength(1);
      expect(api.raw.prepare('SELECT occurrence_count AS c, status FROM reports').all()).toEqual([{ c: 1, status: 'OPEN' }]);
      const [record] = await listAllReports(routeId);
      expect(record?.syncedAt).toBeDefined();

      await syncNow();
      await syncPendingReports();
      expect(posts()).toHaveLength(1);
      expect(api.raw.prepare('SELECT COUNT(*) AS n FROM reports').get()).toEqual({ n: 1 });
    } finally {
      stop();
    }
  });

  it('5. author lists reports, dismisses a duplicate with a reason, resolves this one, and publishes version 2 (a stale If-Match gets 409)', async () => {
    // A second traveler files the same kind of report twice on another checkpoint: one report, count 2.
    const body = { routeVersion: 1, checkpointIndex: 2, type: 'CHANGED_LANDMARK' as const };
    const a = await client.createReport(routeId, recipientToken, body, newIdempotencyKey());
    const b = await client.createReport(routeId, recipientToken, body, newIdempotencyKey());
    expect(b.reportId).toBe(a.reportId);

    const listed = await client.listReports(routeId, authorToken);
    expect(listed.reports).toHaveLength(2);
    expect(listed.reports.find((r) => r.type === 'MISSING_LANDMARK')).toMatchObject({
      occurrenceCount: 1,
      checkpointIndex: 1,
      status: 'OPEN',
    });
    // The recipient token cannot read reports.
    await expect(client.listReports(routeId, recipientToken)).rejects.toMatchObject({ status: 403 });

    rev1 = (await client.getRoute(routeId, authorToken)).revision;

    // The author works through the real screen with their own credential store.
    render(
      <MemoryRouter>
        <AuthorRouteManager routeId={routeId} api={client} credentials={authorStore} />
      </MemoryRouter>,
    );
    await screen.findByTestId('reports-panel');
    expect(screen.getAllByTestId('report')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Changed landmark report' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Why are you dismissing it/), { target: { value: 'Same as the old gate problem' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss report' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Resolve/ })).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Missing landmark report' }));
    await waitFor(() => expect(screen.getByTestId('no-open-reports')).toBeTruthy());
    const after = (await client.listReports(routeId, authorToken)).reports;
    expect(after.find((r) => r.type === 'CHANGED_LANDMARK')).toMatchObject({ status: 'DISMISSED', justification: 'Same as the old gate problem', occurrenceCount: 2 });
    expect(after.find((r) => r.type === 'MISSING_LANDMARK')?.status).toBe('RESOLVED');

    // Publish the correction from the screen (it sends If-Match with the revision it loaded).
    fireEvent.click(screen.getByRole('button', { name: 'Publish correction' }));
    const field = await waitFor(() => {
      const el = document.getElementById(instructionFieldId(V1[1]!.id));
      if (!el) throw new Error('editor not shown');
      return el;
    });
    fireEvent.change(field, { target: { value: V2_CP2_TEXT } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish correction' }));
    await screen.findByText(/Version 2 is published/, undefined, { timeout: 15_000 });

    const now = await client.getRoute(routeId, authorToken);
    expect(now.route.version).toBe(2);
    expect(now.route.checkpoints[1]?.instruction).toBe(V2_CP2_TEXT);
    expect(now.revision).toBeGreaterThan(rev1);

    // A publish that still carries the old revision is rejected.
    const stale = client.publishVersion(routeId, authorToken, { checkpoints: V1 }, rev1);
    await expect(stale).rejects.toBeInstanceOf(ApiError);
    await expect(stale).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect((await client.getRoute(routeId, authorToken)).route.version).toBe(2);
    expect(authorCredential?.version).toBe(2);
  });

  it('6. traveler sync records version 2 without touching the active journey; the badge shows; an explicit restart downloads v2 and completes only after the last confirmation', async () => {
    const result = await refreshSavedRouteStatus();
    expect(result).toMatchObject({ checked: 1, updated: 1, revoked: 0 });
    const saved = await getSavedRoute(routeId);
    expect(saved?.serverVersion).toBe(2);
    expect(saved?.snapshot.version).toBe(1);
    expect(saved?.snapshot.checkpoints[1]?.instruction).toBe('Walk to the red kiosk');
    const active = await getJourney(routeId);
    expect(active).toMatchObject({ routeVersion: 1, navStatus: 'UNCERTAIN', currentCheckpointIndex: 1 });

    render(
      <MemoryRouter initialEntries={['/saved']}>
        <Routes>
          <Route path="/saved" element={<SavedRoutesPage />} />
          <Route path="/route/:id" element={<JourneyScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText('Route Updated');
    expect(screen.getByTestId('local-version').textContent).toBe('1');
    // Nothing was replaced by showing the badge.
    expect((await getSavedRoute(routeId))?.snapshot.version).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Restart Market road with the new version' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Download and restart' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }, { timeout: 15_000 }));

    const replaced = await getSavedRoute(routeId);
    expect(replaced?.snapshot.version).toBe(2);
    expect(replaced?.snapshot.checkpoints[1]?.instruction).toBe(V2_CP2_TEXT);
    expect(replaced?.serverVersion).toBe(2);

    for (let i = 1; i <= 3; i += 1) {
      expect(screen.queryByTestId('journey-complete')).toBeNull();
      await screen.findByText(`Checkpoint ${i} of 3`);
      if (i === 2) expect(instruction()).toBe(V2_CP2_TEXT);
      fireEvent.click(screen.getByRole('button', { name: "I'm here" }));
    }
    await screen.findByTestId('journey-complete');
    expect(await getJourney(routeId)).toMatchObject({ status: 'COMPLETED', routeVersion: 2 });
  });

  it('7. author revokes: refresh marks the route revoked, start and resume are blocked, and a late report is FAILED (FORBIDDEN) without a retry', async () => {
    // Start a fresh journey on v2 so there is something to resume.
    render(
      <MemoryRouter initialEntries={['/saved']}>
        <Routes>
          <Route path="/saved" element={<SavedRoutesPage />} />
          <Route path="/route/:id" element={<JourneyScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Restart Market road' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restart route' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await screen.findByTestId('checkpoint-instruction');
    cleanup();

    await client.revokeRoute(routeId, authorToken);

    const refreshed = await refreshSavedRouteStatus();
    expect(refreshed.revoked).toBe(1);
    expect((await getSavedRoute(routeId))?.serverRevoked).toBe(true);

    // The recipient token is dead: a queued report is refused once and not retried.
    await enqueueReport({ routeId, routeVersion: 2, checkpointIndex: 0, type: 'BLOCKED_PATH' });
    const sleeps: number[] = [];
    const callsBefore = posts().length;
    const outcome = await syncPendingReports({ sleep: async (ms) => void sleeps.push(ms) });
    expect(outcome).toMatchObject({ synced: 0, failed: 1 });
    expect(posts().length - callsBefore).toBe(1);
    expect(sleeps).toEqual([]);
    const failed = await listFailedReports(routeId);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.failureReason).toBe('FORBIDDEN');
    expect(await listPendingReports(routeId)).toHaveLength(0);
    // Direct proof from the server side.
    await expect(
      client.createReport(routeId, recipientToken, { routeVersion: 2, checkpointIndex: 0, type: 'BLOCKED_PATH' }, newIdempotencyKey()),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // The journey screen refuses to start or resume, and the list disables Resume and Restart.
    render(journey(`/route/${routeId}`));
    expect((await screen.findByTestId('revoked-panel')).textContent).toContain(REVOKED_MESSAGE);
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.queryByRole('button', { name: "I'm here" })).toBeNull();
    cleanup();

    render(
      <MemoryRouter>
        <SavedRoutesPage />
      </MemoryRouter>,
    );
    await screen.findByText('Route Revoked');
    expect((screen.getByRole('button', { name: 'Resume Market road' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Restart Market road' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the two devices separate: no author token on the traveler device, no traveler state in the author store', async () => {
    const db = await openGhostRouteDb();
    const everything = JSON.stringify([
      await db.getAll('savedRoutes'),
      await db.getAll('journeyProgress'),
      await db.getAll('pendingReports'),
      await db.getAll('recipientCredentials'),
    ]);
    expect(everything).not.toContain(authorToken);
    expect(everything).toContain(recipientToken);
    // The real author credential store was never used by this test.
    expect(await getAuthorCredential(routeId)).toBeUndefined();
    expect(await listAuthorCredentials()).toEqual([]);
  });
});
