import 'fake-indexeddb/auto';
import type { RouteSnapshot } from '@ghostroute/core';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installFakeGeolocation, removeGeolocation } from '../../geo/testGeolocation';
import { __resetDbForTests, __wipeDbForTests } from '../../idb/db';
import { saveRecipientCredential } from '../../idb/recipientCredentials';
import { listAllReports, removeReport } from '../../idb/pendingReports';
import { saveRoute } from '../../idb/routes';
import { syncPendingReports } from '../../idb/syncManager';
import { JourneyScreen } from './JourneyScreen';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'A'.repeat(43);
const cp = (n: number, anchor?: RouteSnapshot['checkpoints'][number]['anchor']) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  instruction: `Instruction number ${n}`,
  landmarkCues: [{ id: `10000000-0000-4000-8000-00000000000${n}`, description: `Landmark cue ${n}` }],
  ...(anchor ? { anchor } : {}),
});
const snapshot = (): RouteSnapshot => ({
  id: ROUTE_ID,
  name: 'Test route',
  checkpoints: [
    cp(1, { lat: 6.5, lng: 3.35, accuracyM: 10, capturedAt: '2025-01-01T10:00:00.000Z', source: 'manual' }),
    cp(2),
  ],
  version: 1,
  status: 'PUBLISHED',
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-01T10:00:00.000Z',
});

// Coordinates with 7 decimal digits and a non-zero last digit, so their text form cannot appear by accident.
const degrees = (maxWhole: number) =>
  fc
    .tuple(fc.boolean(), fc.integer({ min: 1_000_000, max: maxWhole * 10_000_000 - 1 }), fc.integer({ min: 1, max: 9 }))
    .map(([neg, n, d]) => ((neg ? -1 : 1) * (n * 10 + d)) / 1e7);
const fixArb = fc.record({ lat: degrees(89), lng: degrees(179), accuracy: fc.integer({ min: 1, max: 60 }) });

const forms = (v: number): string[] => [String(v), String(Math.abs(v)), v.toFixed(4), v.toFixed(5), v.toFixed(6)];

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await __wipeDbForTests();
  await __resetDbForTests();
});
afterEach(() => {
  cleanup();
  removeGeolocation();
});

describe('traveler requests', () => {
  // Property 39: Traveler requests never contain coordinates
  // **Validates: Requirements 22.7**
  // One journey screen is mounted once and reused across the 100 runs (fixes, report, sync); the pending queue
  // is emptied between runs. The 120 s limit covers 100 report/sync round trips on slow CI machines.
  it('Property 39: Traveler requests never contain coordinates', async () => {
    let calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const spy = vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      // The first send of each run fails (offline-like), so the report is queued and the sync path sends it next.
      if (calls.length === 1) throw new TypeError('network down');
      return new Response(JSON.stringify({ reportId: ROUTE_ID }), { status: 201, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', spy);
    const fake = installFakeGeolocation('granted');
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    await saveRecipientCredential(ROUTE_ID, TOKEN, '2025-01-02T08:00:00.000Z');

    const r = render(
      <MemoryRouter initialEntries={[`/route/${ROUTE_ID}`]}>
        <Routes>
          <Route path="/route/:id" element={<JourneyScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await r.findByRole('button', { name: 'Start' }));
    fireEvent.click(await r.findByTestId('gps-toggle'));
    await waitFor(() => expect(fake.activeWatchers()).toBe(1));
    await fc.assert(
      fc.asyncProperty(fc.array(fixArb, { minLength: 1, maxLength: 3 }), async (fixes) => {
        calls = [];
        for (const x of await listAllReports(ROUTE_ID)) await removeReport(x.id);
        for (const f of fixes) act(() => fake.emit(f));
        await r.findByTestId('gps-accuracy');

        // report a problem, then sync
        fireEvent.click(r.getByRole('button', { name: 'Report a problem' }));
        fireEvent.click(await r.findByLabelText('Blocked Path'));
        fireEvent.click(r.getByRole('button', { name: 'Send report' }));
        await waitFor(() => expect(r.getByTestId('report-status').textContent).toBeTruthy());
        await syncPendingReports();
        fireEvent.click(r.getByRole('button', { name: 'Done' })); // close the modal so the next run can reopen it

        // GPS never advanced the journey
        expect(r.getByTestId('progress-text').textContent).toBe('0 of 2 confirmed');

        expect(calls.length).toBeGreaterThanOrEqual(2); // the failed send and the sync retry
        for (const c of calls) {
          const text = `${c.url}\n${JSON.stringify(c.init?.headers ?? {})}\n${typeof c.init?.body === 'string' ? c.init.body : ''}`;
          for (const f of fixes) {
            for (const s of [...forms(f.lat), ...forms(f.lng)]) expect(text).not.toContain(s);
          }
          expect(text).not.toMatch(/"(lat|lng|latitude|longitude)"/i);
          expect(text).not.toMatch(/[?&](lat|lng|latitude|longitude)=/i);
        }
      }),
      { numRuns: 100 },
    );
    r.unmount();
    fake.restore();
  }, 120_000);
});
