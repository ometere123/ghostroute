// Property 50: Demo journey performs no network writes
// **Validates: Requirements 10.3, 10.4**
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __wipeDbForTests } from '../idb/db';
import { getAllRoutes } from '../idb/routes';
import { listAllReports } from '../idb/pendingReports';
import { DemoJourney } from './DemoJourney';

type Act =
  | 'start'
  | 'here'
  | 'answer'
  | 'cant'
  | 'found'
  | 'report'
  | 'saveReport'
  | 'done'
  | 'exit'
  | 'back'
  | 'startReal';

const ACTS: readonly Act[] = ['start', 'here', 'answer', 'cant', 'found', 'report', 'saveReport', 'done', 'exit', 'back', 'startReal'];

function press(name: RegExp | string): void {
  const el = screen.queryByRole('button', { name });
  if (el && !(el as HTMLButtonElement).disabled) fireEvent.click(el);
}

function perform(act: Act): void {
  switch (act) {
    case 'start': return press('Start');
    case 'here': return press(/I'm here/);
    case 'answer': return press('The blue gate');
    case 'cant': return press(/can't find it/i);
    case 'found': return press('I found it');
    case 'report': return press('Report a problem');
    case 'saveReport': {
      const radio = screen.queryByLabelText('Blocked Path');
      if (radio) fireEvent.click(radio);
      return press('Save demo report');
    }
    case 'done': return press('Done');
    case 'exit': return press('Exit demo');
    case 'back': return press('Back to the demo');
    case 'startReal': return press('Start a real route');
  }
}

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrSend: { mock: { calls: unknown[] } };
let idbOpen: { mock: { calls: unknown[] } };
let beacon: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await __wipeDbForTests();
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  beacon = vi.fn();
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { sendBeacon: beacon }));
  xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send');
  idbOpen = vi.spyOn(indexedDB, 'open');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Property 50: demo journey performs no network writes', () => {
  it('makes no fetch, XHR, beacon or IndexedDB access for any action sequence', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(...ACTS), { minLength: 1, maxLength: 12 }), async (acts) => {
        const onStart = vi.fn();
        const { unmount } = render(<DemoJourney onStartRealRoute={onStart} />);
        for (const act of acts) perform(act);
        unmount();
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(xhrSend.mock.calls).toHaveLength(0);
        expect(beacon).not.toHaveBeenCalled();
        expect(idbOpen.mock.calls).toHaveLength(0);
      }),
      { numRuns: 100 },
    );
    // The real stores are still empty (opening them here is after the property, so the spy checks above held).
    expect(await getAllRoutes()).toEqual([]);
    // Reports are stored per route. The demo's route id (and any other) must have none.
    expect(await listAllReports('demo-journey')).toEqual([]);
    expect(await listAllReports('00000000-0000-4000-8000-000000000000')).toEqual([]);
  }, 120_000);

  it('only calls onStartRealRoute after the explicit button is pressed', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...ACTS.filter((a) => a !== 'startReal')), { maxLength: 20 }), (acts) => {
        const onStart = vi.fn();
        const { unmount } = render(<DemoJourney onStartRealRoute={onStart} />);
        for (const act of acts) perform(act);
        unmount();
        expect(onStart).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
