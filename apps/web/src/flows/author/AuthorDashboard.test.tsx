import 'fake-indexeddb/auto';
import type { Report, RouteSnapshot } from '@ghostroute/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../../api/client';
import {
  closeCredentialsDb,
  deleteAuthorCredential,
  getAuthorCredential,
  listAuthorCredentials,
  saveAuthorCredential,
  type AuthorCredential,
} from '../../store/authorCredentials';
import { AuthorDashboard } from './AuthorDashboard';
import { CONFLICT_MESSAGE, FORBIDDEN_MESSAGE, groupReportsByCheckpoint, justificationError } from './authorModel';
import { NO_CREDENTIAL_MESSAGE, type AuthorApi, type CredentialStore } from './AuthorRouteManager';

const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ROUTE_ID = uuid(1);
const AUTHOR_TOKEN = 'Abc_def-'.repeat(5) + 'xyz';
const T0 = '2026-03-01T10:00:00.000Z';

const credential: AuthorCredential = {
  routeId: ROUTE_ID,
  authorToken: AUTHOR_TOKEN,
  shareUrl: `https://example.test/route/${ROUTE_ID}?token=${'S'.repeat(43)}`,
  routeName: 'Synthetic market road',
  version: 1,
  createdAt: T0,
};

const route: RouteSnapshot = {
  id: ROUTE_ID,
  name: 'Synthetic market road',
  checkpoints: [
    { id: uuid(11), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(21), description: 'blue gate' }] },
    {
      id: uuid(12),
      instruction: 'Turn at the kiosk',
      landmarkCues: [{ id: uuid(22), description: 'kiosk' }],
      recoveryInstructions: 'Ask at the kiosk',
    },
  ],
  version: 1,
  status: 'PUBLISHED',
  createdAt: T0,
  updatedAt: T0,
};

const report = (n: number, over: Partial<Report> = {}): Report => ({
  id: uuid(100 + n),
  routeId: ROUTE_ID,
  routeVersion: 1,
  checkpointIndex: 0,
  type: 'BLOCKED_PATH',
  status: 'OPEN',
  occurrenceCount: 1,
  createdAt: T0,
  ...over,
});

type Calls = Record<string, unknown[][]>;

function makeApi(overrides: Partial<AuthorApi> = {}, reports: Report[] = []): { api: AuthorApi; calls: Calls } {
  const calls: Calls = {};
  const track =
    <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
    (...args: A): R => {
      (calls[name] ??= []).push(args);
      return fn(...args);
    };
  const api: AuthorApi = {
    getRoute: track('getRoute', async () => ({ route, revision: 4 })),
    listReports: track('listReports', async () => ({ reports })),
    updateReport: track('updateReport', async (_r: string, _t: string, id: string, req) => {
      const found = reports.find((x) => x.id === id)!;
      return {
        report: {
          ...found,
          status: req.status,
          ...(req.justification ? { justification: req.justification } : {}),
        },
      };
    }),
    publishVersion: track('publishVersion', async () => ({
      version: 2,
      token: AUTHOR_TOKEN,
      shareUrl: `https://example.test/route/${ROUTE_ID}?token=${'N'.repeat(43)}`,
    })),
    rotateRecipientToken: track('rotateRecipientToken', async () => ({
      shareUrl: `https://example.test/route/${ROUTE_ID}?token=${'R'.repeat(43)}`,
    })),
    revokeRoute: track('revokeRoute', async () => ({ routeId: ROUTE_ID, status: 'REVOKED' as const })),
    ...overrides,
  };
  return { api, calls };
}

const store: CredentialStore = {
  get: (id) => getAuthorCredential(id),
  save: saveAuthorCredential,
  remove: deleteAuthorCredential,
};

function renderManager(api: AuthorApi) {
  return render(
    <MemoryRouter initialEntries={[`/author/${ROUTE_ID}`]}>
      <Routes>
        <Route path="/author" element={<AuthorDashboard api={api} credentials={store} />} />
        <Route path="/author/:routeId" element={<AuthorDashboard api={api} credentials={store} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function clearCredentials() {
  for (const c of await listAuthorCredentials()) await deleteAuthorCredential(c.routeId);
}

beforeEach(async () => {
  await clearCredentials();
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await clearCredentials();
  await closeCredentialsDb();
});

describe('authorModel', () => {
  it('groups reports by checkpoint in order, most reported first', () => {
    const groups = groupReportsByCheckpoint([
      report(1, { checkpointIndex: 2 }),
      report(2, { checkpointIndex: 0, occurrenceCount: 1 }),
      report(3, { checkpointIndex: 0, occurrenceCount: 3, type: 'MISSING_LANDMARK' }),
    ]);
    expect(groups.map((g) => g.checkpointIndex)).toEqual([0, 2]);
    expect(groups[0]!.reports.map((r) => r.occurrenceCount)).toEqual([3, 1]);
  });

  it('accepts a justification of 3 to 500 characters (trimmed) and rejects the rest', () => {
    expect(justificationError('ab')).not.toBeNull();
    expect(justificationError('  ab  ')).not.toBeNull();
    expect(justificationError('abc')).toBeNull();
    expect(justificationError('a'.repeat(500))).toBeNull();
    expect(justificationError('a'.repeat(501))).not.toBeNull();
  });
});

describe('AuthorDashboard list (/author)', () => {
  it('shows an empty state when this device holds no author keys', async () => {
    render(
      <MemoryRouter initialEntries={['/author']}>
        <Routes>
          <Route path="/author" element={<AuthorDashboard />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('author-empty')).toBeTruthy();
  });

  it('lists routes from the saved credentials with a Manage link, and never prints the token', async () => {
    await saveAuthorCredential(credential);
    const { container } = render(
      <MemoryRouter initialEntries={['/author']}>
        <Routes>
          <Route path="/author" element={<AuthorDashboard />} />
        </Routes>
      </MemoryRouter>,
    );
    const link = await screen.findByRole('link', { name: 'Manage Synthetic market road' });
    expect(link.getAttribute('href')).toBe(`/author/${ROUTE_ID}`);
    expect(container.textContent).not.toContain(AUTHOR_TOKEN);
  });
});

describe('AuthorDashboard manage (/author/:routeId)', () => {
  it('needs the author credential saved on this device', async () => {
    const { api, calls } = makeApi();
    renderManager(api);
    expect((await screen.findByTestId('no-credential')).textContent).toContain(NO_CREDENTIAL_MESSAGE);
    expect(calls['getRoute']).toBeUndefined();
  });

  it('shows an unavailable-offline state and no report data when the server cannot be reached', async () => {
    await saveAuthorCredential(credential);
    const { api } = makeApi({
      getRoute: async () => {
        throw new NetworkError('offline', 'You are offline.');
      },
      listReports: async () => {
        throw new NetworkError('offline', 'You are offline.');
      },
    });
    renderManager(api);
    const offline = await screen.findByTestId('author-offline');
    expect(offline.textContent).toContain('Reports unavailable offline');
    expect(screen.queryByTestId('reports-panel')).toBeNull();
    expect(screen.queryByTestId('report')).toBeNull();
  });

  it('shows the 403 state and lets the author remove the key from this device', async () => {
    await saveAuthorCredential(credential);
    const { api } = makeApi({
      getRoute: async () => {
        throw new ApiError(403, 'FORBIDDEN', 'This link or token is not valid.');
      },
    });
    renderManager(api);
    expect((await screen.findByTestId('author-forbidden')).textContent).toContain(FORBIDDEN_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from this device' }));
    await waitFor(() => expect(screen.getByTestId('no-credential')).toBeTruthy());
    expect(await getAuthorCredential(ROUTE_ID)).toBeUndefined();
  });

  it('lists reports grouped by checkpoint with type, count and notified state, using the author token only', async () => {
    await saveAuthorCredential(credential);
    const reports = [
      report(1, { checkpointIndex: 1, type: 'MISSING_LANDMARK', occurrenceCount: 3, authorNotifiedAt: T0 }),
      report(2, { checkpointIndex: 0, type: 'BLOCKED_PATH', occurrenceCount: 1 }),
      report(3, { checkpointIndex: 0, type: 'CHANGED_LANDMARK', occurrenceCount: 2, note: 'Gate is now green' }),
      report(4, { checkpointIndex: 1, status: 'RESOLVED' }),
    ];
    const { api, calls } = makeApi({}, reports);
    const { container } = renderManager(api);
    await screen.findByTestId('reports-panel');
    expect(calls['getRoute']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN]);
    expect(calls['listReports']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN]);

    const open = within(screen.getByTestId('reports-panel'));
    const groups = open.getAllByTestId('report-group').filter((g) => !g.closest('details'));
    expect(groups.map((g) => g.getAttribute('data-checkpoint-index'))).toEqual(['0', '1']);
    const first = within(groups[0]!).getAllByTestId('report');
    expect(first.map((r) => r.getAttribute('data-report-id'))).toEqual([uuid(103), uuid(102)]);
    expect(within(first[0]!).getByText('Changed landmark')).toBeTruthy();
    expect(within(first[0]!).getByTestId('report-count').textContent).toBe('Reported 2 times');
    expect(within(first[0]!).getByTestId('report-notified').textContent).toBe('Not notified');
    expect(within(first[0]!).getByText(/Gate is now green/)).toBeTruthy();
    const third = within(groups[1]!).getByTestId('report');
    expect(within(third).getByTestId('report-notified').textContent).toBe('Notified');
    expect(within(third).getByTestId('report-count').textContent).toBe('Reported 3 times');
    expect(within(screen.getByTestId('closed-reports')).getAllByTestId('report')).toHaveLength(1);
    expect(container.textContent).not.toContain(AUTHOR_TOKEN);
  });

  it('dismiss needs a justification of at least 3 characters, shown as an inline error', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi({}, [report(1)]);
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss Blocked path report' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss report' }));
    expect(within(dialog).getByRole('alert').textContent).toContain('at least 3 characters');
    expect(calls['updateReport']).toBeUndefined();

    fireEvent.change(within(dialog).getByLabelText(/Why are you dismissing it/), { target: { value: 'ab' } });
    expect(within(dialog).getByRole('alert')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss report' }));
    expect(calls['updateReport']).toBeUndefined();

    fireEvent.change(within(dialog).getByLabelText(/Why are you dismissing it/), { target: { value: '  Path was reopened  ' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss report' }));
    await waitFor(() => expect(calls['updateReport']).toHaveLength(1));
    expect(calls['updateReport']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN, uuid(101), { status: 'DISMISSED', justification: 'Path was reopened' }]);
    await waitFor(() => expect(screen.getByTestId('no-open-reports')).toBeTruthy());
    expect(within(screen.getByTestId('closed-reports')).getByTestId('report-status').textContent).toContain('Dismissed');
  });

  it('resolves an open report', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi({}, [report(1)]);
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve Blocked path report' }));
    await waitFor(() => expect(screen.getByTestId('no-open-reports')).toBeTruthy());
    expect(calls['updateReport']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN, uuid(101), { status: 'RESOLVED' }]);
  });

  it('publishes a correction seeded from the current version with the loaded revision as If-Match', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi();
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish correction' }));
    const editor = await screen.findByTestId('correction-editor');
    const instruction = within(editor).getAllByLabelText('What should the traveler do here?')[0] as HTMLTextAreaElement;
    expect(instruction.value).toBe('Walk to the blue gate');
    fireEvent.change(instruction, { target: { value: 'Walk to the green gate' } });
    fireEvent.click(within(editor).getAllByRole('button', { name: 'Publish correction' }).at(-1)!);

    await waitFor(() => expect(calls['publishVersion']).toHaveLength(1));
    const [id, token, body, revision, key] = calls['publishVersion']![0]!;
    expect([id, token, revision]).toEqual([ROUTE_ID, AUTHOR_TOKEN, 4]);
    expect(typeof key).toBe('string');
    const sent = (body as { checkpoints: RouteSnapshot['checkpoints'] }).checkpoints;
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ id: uuid(11), instruction: 'Walk to the green gate' });
    expect(sent[1]).toEqual(route.checkpoints[1]);
    expect((await screen.findByTestId('share-link-card')).textContent).toContain('New share link');
    expect(await getAuthorCredential(ROUTE_ID)).toMatchObject({ version: 2 });
  });

  it('blocks publishing a correction with an empty instruction or a blank landmark cue', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi();
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish correction' }));
    const editor = await screen.findByTestId('correction-editor');
    const publish = () => within(editor).getAllByRole('button', { name: 'Publish correction' }).at(-1) as HTMLButtonElement;
    expect(publish().disabled).toBe(false);

    fireEvent.change(within(editor).getAllByLabelText('What should the traveler do here?')[0]!, { target: { value: '   ' } });
    expect(publish().disabled).toBe(true);
    fireEvent.change(within(editor).getAllByLabelText('What should the traveler do here?')[0]!, { target: { value: 'Walk on' } });
    expect(publish().disabled).toBe(false);

    fireEvent.change(within(editor).getByLabelText('Landmark cue 1', { selector: '#cp-' + uuid(11) + '-cue-' + uuid(21) }), {
      target: { value: '   ' },
    });
    expect(publish().disabled).toBe(true);
    expect(calls['publishVersion']).toBeUndefined();
  });

  it('shows the conflict message with a Reload when someone published a newer version (409)', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi({
      publishVersion: async () => {
        throw new ApiError(409, 'CONFLICT', 'This route was changed by someone else. Reload it and try again.');
      },
    });
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish correction' }));
    const editor = await screen.findByTestId('correction-editor');
    fireEvent.click(within(editor).getAllByRole('button', { name: 'Publish correction' }).at(-1)!);
    const error = await screen.findByTestId('correction-error');
    expect(error.textContent).toContain(CONFLICT_MESSAGE);
    fireEvent.click(within(error).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(calls['getRoute']).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('correction-editor')).toBeNull());
  });

  it('shows the server publish-gate issues on a 422 and keeps the edits', async () => {
    await saveAuthorCredential(credential);
    const { api } = makeApi({
      publishVersion: async () => {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Cannot publish yet.', [
          { field: 'checkpoints.1', message: 'MISSING_LANDMARK_CUES: Checkpoint 2 has a blank landmark cue.' },
        ]);
      },
    });
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish correction' }));
    const editor = await screen.findByTestId('correction-editor');
    fireEvent.click(within(editor).getAllByRole('button', { name: 'Publish correction' }).at(-1)!);
    const error = await screen.findByTestId('correction-error');
    expect(error.textContent).toContain('Cannot publish yet.');
    expect(error.textContent).toContain('MISSING_LANDMARK_CUES');
    expect(screen.getByTestId('correction-editor')).toBeTruthy();
  });

  it('rotates the recipient link after confirmation and keeps the old link until then', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi();
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Rotate recipient link' }));
    const dialog = await screen.findByRole('dialog');
    expect(calls['rotateRecipientToken']).toBeUndefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create new link' }));
    const card = await screen.findByTestId('share-link-card');
    expect((within(card).getByLabelText('New share link') as HTMLInputElement).value).toContain('R'.repeat(43));
    expect(calls['rotateRecipientToken']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN]);
    expect((await getAuthorCredential(ROUTE_ID))?.shareUrl).toContain('R'.repeat(43));
  });

  it('revokes the route only after confirmation', async () => {
    await saveAuthorCredential(credential);
    const { api, calls } = makeApi();
    renderManager(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke route' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls['revokeRoute']).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke route' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Revoke route' }));
    expect((await screen.findByTestId('author-forbidden')).textContent).toContain('This route is revoked');
    expect(calls['revokeRoute']![0]).toEqual([ROUTE_ID, AUTHOR_TOKEN]);
  });
});
