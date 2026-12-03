import 'fake-indexeddb/auto';
import type { ReportType } from '@ghostroute/core';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { __resetDbForTests, __wipeDbForTests } from '../../idb/db';
import { getPendingReports } from '../../idb/pendingReports';
import { REPORT_QUEUED_MESSAGE, ReportModal } from './ReportModal';

const LABELS: Record<ReportType, string> = {
  MISSING_LANDMARK: 'Missing Landmark',
  CHANGED_LANDMARK: 'Changed Landmark',
  BLOCKED_PATH: 'Blocked Path',
};

const original = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
beforeAll(() => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
});
afterAll(async () => {
  delete (navigator as unknown as Record<string, unknown>)['onLine'];
  if (original) Object.defineProperty(Navigator.prototype, 'onLine', original);
  await __wipeDbForTests();
  await __resetDbForTests();
});
afterEach(() => cleanup());

describe('offline report queuing', () => {
  // Property 22: Offline report queuing
  // **Validates: Requirements 12.3**
  it('Property 22: an offline report is queued and the queued message is shown', async () => {
    const arb = fc.record({
      routeId: fc.uuid(),
      routeVersion: fc.integer({ min: 1, max: 50 }),
      checkpointIndex: fc.integer({ min: 0, max: 20 }),
      type: fc.constantFrom<ReportType>('MISSING_LANDMARK', 'CHANGED_LANDMARK', 'BLOCKED_PATH'),
    });
    await fc.assert(
      fc.asyncProperty(arb, async ({ routeId, routeVersion, checkpointIndex, type }) => {
        await __wipeDbForTests();
        expect(navigator.onLine).toBe(false);
        const { getByLabelText, getByRole, getByTestId, unmount } = render(
          <ReportModal open onClose={() => undefined} routeId={routeId} routeVersion={routeVersion} checkpointIndex={checkpointIndex} online={navigator.onLine} onReported={() => undefined} />,
        );
        fireEvent.click(getByLabelText(LABELS[type]));
        fireEvent.click(getByRole('button', { name: 'Send report' }));
        await waitFor(() => expect(getByTestId('report-status').textContent).toBe(REPORT_QUEUED_MESSAGE));
        const queued = await getPendingReports(routeId);
        expect(queued).toHaveLength(1);
        expect(queued[0]?.report).toMatchObject({ routeId, routeVersion, checkpointIndex, type });
        unmount();
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
