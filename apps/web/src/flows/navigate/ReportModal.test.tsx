import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetDbForTests, __wipeDbForTests } from '../../idb/db';
import { listPendingReports, listAllReports } from '../../idb/pendingReports';
import { REPORT_QUEUED_MESSAGE, REPORT_SENT_MESSAGE, ReportModal, submitReport } from './ReportModal';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'A'.repeat(43);

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  cleanup();
  await __resetDbForTests();
});

describe('submitReport', () => {
  it('queues without calling the API when offline', async () => {
    const send = vi.fn();
    const out = await submitReport({ routeId: ROUTE_ID, routeVersion: 1, checkpointIndex: 1, type: 'BLOCKED_PATH', online: false, token: TOKEN, send });
    expect(out).toBe('queued');
    expect(send).not.toHaveBeenCalled();
    expect(await listPendingReports(ROUTE_ID)).toHaveLength(1);
  });

  it('writes to IndexedDB first, then sends with the same idempotency key', async () => {
    const send = vi.fn(async (_r: string, _t: string, _b: unknown, key: string) => {
      const queued = await listPendingReports(ROUTE_ID);
      expect(queued[0]?.idempotencyKey).toBe(key); // already stored when the request goes out
      return { reportId: '44444444-4444-4444-8444-444444444444' };
    });
    const out = await submitReport({ routeId: ROUTE_ID, routeVersion: 1, checkpointIndex: 0, type: 'MISSING_LANDMARK', online: true, token: TOKEN, send });
    expect(out).toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await listPendingReports(ROUTE_ID)).toHaveLength(0);
    expect(await listAllReports(ROUTE_ID)).toHaveLength(1);
  });

  it('keeps the report queued when the send fails', async () => {
    const send = vi.fn(async () => {
      throw new Error('network');
    });
    const out = await submitReport({ routeId: ROUTE_ID, routeVersion: 1, checkpointIndex: 0, type: 'CHANGED_LANDMARK', online: true, token: TOKEN, send });
    expect(out).toBe('queued');
    expect(await listPendingReports(ROUTE_ID)).toHaveLength(1);
  });
});

describe('ReportModal', () => {
  const setup = (online: boolean) => {
    const onReported = vi.fn();
    const utils = render(
      <ReportModal open onClose={() => undefined} routeId={ROUTE_ID} routeVersion={1} checkpointIndex={2} online={online} onReported={onReported} />,
    );
    return { ...utils, onReported };
  };

  it('offers the three report types and requires one', () => {
    const { getByLabelText, getByRole, findByRole } = setup(true);
    for (const name of ['Missing Landmark', 'Changed Landmark', 'Blocked Path']) expect(getByLabelText(name)).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Send report' }));
    return findByRole('alert').then((a) => expect(a.textContent).toContain('Choose a report type'));
  });

  it('offline: saves to the queue and says it will send when back online', async () => {
    const { getByLabelText, getByRole, getByTestId, onReported } = setup(false);
    expect(getByTestId('report-offline-note')).toBeTruthy();
    fireEvent.click(getByLabelText('Blocked Path'));
    fireEvent.click(getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(getByTestId('report-status').textContent).toBe(REPORT_QUEUED_MESSAGE));
    expect(onReported).toHaveBeenCalledWith(2, 'queued');
    const queued = await listPendingReports(ROUTE_ID);
    expect(queued[0]?.report).toMatchObject({ checkpointIndex: 2, type: 'BLOCKED_PATH', routeVersion: 1 });
    expect(REPORT_SENT_MESSAGE).toBe('Sent');
  });
});
