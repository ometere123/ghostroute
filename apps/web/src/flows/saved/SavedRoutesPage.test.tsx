import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../api/client';
import { __wipeDbForTests } from '../../idb/db';
import { getJourney } from '../../idb/journeys';
import { getRoute } from '../../idb/routes';
import { listAllReports, listFailedReports, listPendingReports, markReportFailed } from '../../idb/pendingReports';
import { getRecipientCredential, saveRecipientCredential } from '../../idb/recipientCredentials';
import { __resetSyncStateForTests } from '../../idb/syncManager';
import { buildSavedRouteEntry, STALE_AFTER_MS } from './savedRouteModel';
import { EMPTY_TITLE, NOT_CHECKED_MESSAGE, OFFLINE_NOTICE, REVOKED_MESSAGE } from './SavedRoutesView';
import { SavedRoutesPage } from './SavedRoutesPage';
import { NOW, seedRoute, snapshotFor, uuid, type RouteSeed } from './savedRoutesTestKit';
import { UPDATE_MESSAGE, VersionUpdateBannerView } from './VersionUpdateBannerView';

let onLine = true;

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
  onLine = true;
  vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await __wipeDbForTests();
});

const base = (over: Partial<RouteSeed> = {}): RouteSeed => ({
  n: 1,
  name: 'Synthetic route one',
  localVersion: 1,
  revoked: false,
  journey: 'none',
  pendingReports: 0,
  checkedAt: NOW,
  ...over,
});

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}</p>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/saved']}>
      <Routes>
        <Route path="/saved" element={<SavedRoutesPage now={() => new Date(NOW)} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('SavedRoutesPage', () => {
  it('shows a loading skeleton, then the empty state when nothing is saved', async () => {
    renderPage();
    expect(screen.getByTestId('saved-routes-loading')).toBeTruthy();
    expect(await screen.findByText(EMPTY_TITLE)).toBeTruthy();
    expect(screen.queryByTestId('saved-routes-loading')).toBeNull();
  });

  it('shows the three journey states with the matching actions', async () => {
    await seedRoute(base({ n: 1, name: 'Not started route' }));
    await seedRoute(base({ n: 2, name: 'In progress route', journey: 'IN_PROGRESS' }));
    await seedRoute(base({ n: 3, name: 'Completed route', journey: 'COMPLETED' }));
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(3));
    const el = (n: number) => screen.getAllByTestId('saved-route').find((x) => x.getAttribute('data-route-id') === uuid(n))!;
    expect(within(el(1)).getByTestId('journey-status').textContent).toBe('Not Started');
    expect(within(el(1)).getByRole('button', { name: 'Open Not started route' })).toBeTruthy();
    expect(within(el(1)).queryByRole('button', { name: /^Restart/ })).toBeNull();
    expect(within(el(2)).getByTestId('journey-status').textContent).toBe('In Progress');
    expect(within(el(2)).getByRole('button', { name: 'Resume In progress route' })).toBeTruthy();
    expect(within(el(2)).getByRole('button', { name: 'Restart In progress route' })).toBeTruthy();
    expect(within(el(3)).getByTestId('journey-status').textContent).toBe('Completed');
    expect(within(el(3)).getByRole('button', { name: 'Open Completed route' })).toBeTruthy();
  });

  it('shows Pending Sync when reports are waiting, and Offline with a notice when there is no connection', async () => {
    await seedRoute(base({ n: 1, name: 'With report', pendingReports: 2 }));
    await seedRoute(base({ n: 2, name: 'Without report' }));
    onLine = false;
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(2));
    const syncs = screen.getAllByTestId('sync-status').map((x) => x.textContent);
    expect(syncs.sort()).toEqual(['Offline', 'Pending Sync']);
    expect(screen.getByTestId('offline-notice').textContent).toBe(OFFLINE_NOTICE);
  });

  it('warns when the copy was not checked in the last 24 hours, and shows Last synced', async () => {
    const old = new Date(Date.parse(NOW) - STALE_AFTER_MS - 60_000).toISOString();
    await seedRoute(base({ n: 1, name: 'Old check', checkedAt: old }));
    await seedRoute(base({ n: 2, name: 'Fresh check' }));
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(2));
    const warnings = screen.getAllByTestId('not-checked-recently');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.textContent).toContain(NOT_CHECKED_MESSAGE);
    expect(screen.getAllByTestId('last-synced')).toHaveLength(2);
  });

  it('shows Route Updated for a newer server version, and Route Revoked with disabled navigation', async () => {
    await seedRoute(base({ n: 1, name: 'Updated route', serverVersion: 2, journey: 'IN_PROGRESS' }));
    await seedRoute(base({ n: 2, name: 'Revoked route', revoked: true, journey: 'IN_PROGRESS' }));
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(2));
    expect(screen.getAllByText('Route Updated')).toHaveLength(1);
    expect(screen.getAllByText('Route Revoked')).toHaveLength(1);
    expect(screen.getByTestId('revoked-message').textContent).toBe(REVOKED_MESSAGE);
    for (const name of ['Resume Revoked route', 'Restart Revoked route']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((screen.getByRole('button', { name: 'Resume Updated route' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Resume goes to the route screen without clearing progress', async () => {
    await seedRoute(base({ journey: 'IN_PROGRESS' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume Synthetic route one' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/route/${uuid(1)}`));
    expect(await getJourney(uuid(1))).toBeDefined();
  });

  it('Restart asks first, then clears the journey and opens the route', async () => {
    await seedRoute(base({ journey: 'IN_PROGRESS' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Restart Synthetic route one' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await getJourney(uuid(1))).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Restart Synthetic route one' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restart route' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/route/${uuid(1)}`));
    expect(await getJourney(uuid(1))).toBeUndefined();
    expect(await getRoute(uuid(1))).toBeDefined();
  });

  it('Delete asks first, then removes the route, its journey and its queued reports', async () => {
    await seedRoute(base({ n: 1, name: 'Doomed', journey: 'IN_PROGRESS', pendingReports: 2 }));
    await seedRoute(base({ n: 2, name: 'Survivor' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Doomed' }));
    const dialog = await screen.findByRole('dialog');
    expect(await getRoute(uuid(1))).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete route' }));
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(1));
    expect(await getRoute(uuid(1))).toBeUndefined();
    expect(await getJourney(uuid(1))).toBeUndefined();
    expect(await listAllReports(uuid(1))).toEqual([]);
    expect(await getRoute(uuid(2))).toBeDefined();
  });
});

describe('SavedRoutesPage integration follow-ups', () => {
  it('Delete also removes that route\'s recipient credential and keeps the other route\'s', async () => {
    await seedRoute(base({ n: 1, name: 'Doomed' }));
    await seedRoute(base({ n: 2, name: 'Survivor' }));
    await saveRecipientCredential(uuid(1), 'token-one', NOW);
    await saveRecipientCredential(uuid(2), 'token-two', NOW);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Doomed' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete route' }));
    await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(1));
    expect(await getRecipientCredential(uuid(1))).toBeUndefined();
    expect((await getRecipientCredential(uuid(2)))?.token).toBe('token-two');
  });

  it('shows "Retry failed reports" only when a report failed, and pressing it re-queues the report', async () => {
    await seedRoute(base({ n: 1, pendingReports: 1 }));
    renderPage();
    await screen.findByTestId('saved-route');
    expect(screen.queryByRole('button', { name: 'Retry failed reports' })).toBeNull();
    cleanup();

    await markReportFailed(uuid(6010), NOW); // seed id for route 1, report 0; no credential, so nothing is sent
    renderPage();
    const button = await screen.findByRole('button', { name: 'Retry failed reports' });
    expect(button.getAttribute('aria-describedby')).toBe('failed-reports-text');
    expect(screen.getByTestId('failed-reports').textContent).toContain('1 report could not be sent.');
    expect(await listFailedReports()).toHaveLength(1);

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry failed reports' })).toBeNull());
    expect(await listFailedReports()).toHaveLength(0);
    expect(await listPendingReports()).toHaveLength(1);
  });
});

describe('SavedRoutesPage restart with the new version', () => {
  const v2 = () => ({ ...snapshotFor({ n: 1, name: 'Synthetic route one', localVersion: 2 }), updatedAt: '2026-02-01T00:00:00.000Z' });
  const renderWith = (fetchRoute: NonNullable<Parameters<typeof SavedRoutesPage>[0]>['fetchRoute']) =>
    render(
      <MemoryRouter initialEntries={['/saved']}>
        <Routes>
          <Route path="/saved" element={<SavedRoutesPage now={() => new Date(NOW)} fetchRoute={fetchRoute} />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );

  it('is offered only when a newer version exists, and changes nothing until confirmed', async () => {
    await seedRoute(base({ n: 1, name: 'Updated route', serverVersion: 2, journey: 'IN_PROGRESS' }));
    await seedRoute(base({ n: 2, name: 'Current route', journey: 'IN_PROGRESS' }));
    await saveRecipientCredential(uuid(1), 'tok-recipient', NOW);
    const fetchRoute = vi.fn();
    renderWith(fetchRoute);
    fireEvent.click(await screen.findByRole('button', { name: 'Restart Updated route with the new version' }));
    expect(screen.queryByRole('button', { name: 'Restart Current route with the new version' })).toBeNull();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchRoute).not.toHaveBeenCalled();
    expect((await getRoute(uuid(1)))?.snapshot.version).toBe(1);
    expect(await getJourney(uuid(1))).toBeDefined();
  });

  it('downloads the latest version with the stored credential, replaces the snapshot and clears the journey', async () => {
    await seedRoute(base({ n: 1, serverVersion: 2, journey: 'IN_PROGRESS' }));
    await saveRecipientCredential(uuid(1), 'tok-recipient', NOW);
    const fetchRoute = vi.fn(async () => ({ route: v2(), revision: 2 }));
    renderWith(fetchRoute);
    fireEvent.click(await screen.findByRole('button', { name: 'Restart Synthetic route one with the new version' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Download and restart' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/route/${uuid(1)}`));
    expect(fetchRoute).toHaveBeenCalledWith(uuid(1), 'tok-recipient');
    const saved = await getRoute(uuid(1));
    expect(saved?.snapshot.version).toBe(2);
    expect(saved?.serverVersion).toBe(2);
    expect(await getJourney(uuid(1))).toBeUndefined();
  });

  it('keeps the old copy and journey when the download fails', async () => {
    await seedRoute(base({ n: 1, serverVersion: 2, journey: 'IN_PROGRESS' }));
    await saveRecipientCredential(uuid(1), 'tok-recipient', NOW);
    const fetchRoute = vi.fn(async () => {
      throw new NetworkError('unreachable', 'down');
    });
    renderWith(fetchRoute);
    fireEvent.click(await screen.findByRole('button', { name: 'Restart Synthetic route one with the new version' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Download and restart' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing was changed');
    expect((await getRoute(uuid(1)))?.snapshot.version).toBe(1);
    expect(await getJourney(uuid(1))).toBeDefined();
  });
});

describe('buildSavedRouteEntry', () => {
  it('uses the saved time when the server was never checked, and treats an unreadable time as not checked recently', async () => {
    await seedRoute(base());
    const record = (await getRoute(uuid(1)))!;
    const { serverCheckedAt: _drop, ...rest } = record;
    void _drop;
    const entry = buildSavedRouteEntry({ record: rest, journey: undefined, pendingReportCount: 0, online: true, now: new Date(NOW) });
    expect(entry.lastSyncedAt).toBe(record.savedAt);
    expect(entry.notCheckedRecently).toBe(false);
    const broken = buildSavedRouteEntry({ record: { ...rest, savedAt: 'not a date' }, journey: undefined, pendingReportCount: 0, online: true, now: new Date(NOW) });
    expect(broken.notCheckedRecently).toBe(true);
  });
});

describe('VersionUpdateBannerView', () => {
  it('offers Reload and Not now, and does nothing until one is pressed', () => {
    const onReload = vi.fn();
    const onDismiss = vi.fn();
    render(<VersionUpdateBannerView onReload={onReload} onDismiss={onDismiss} />);
    expect(screen.getByTestId('version-update-banner').textContent).toContain(UPDATE_MESSAGE.trim());
    expect(onReload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
