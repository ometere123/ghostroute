import { confirmedCount, createInitialState, tryTransition, type NavigationState } from '@ghostroute/core';
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { formatProgress, ProgressIndicator } from './ProgressIndicator';

afterEach(cleanup);

/** A reachable state with exactly `confirmed` checkpoints confirmed out of `total`. */
function stateWithConfirmed(total: number, confirmed: number): NavigationState {
  let state = createInitialState(total);
  const steps: Array<'START' | 'CONFIRM' | 'ADVANCE'> = ['START'];
  for (let i = 0; i < confirmed; i += 1) steps.push('CONFIRM', 'ADVANCE');
  for (const type of steps) {
    const r = tryTransition(state, { type });
    if (!r.ok) throw new Error(`${type} was rejected`);
    state = r.state;
  }
  return state;
}

describe('ProgressIndicator', () => {
  it('shows "0 of 4 confirmed" before anything is confirmed', () => {
    const { getByTestId } = render(<ProgressIndicator confirmed={0} total={4} />);
    expect(getByTestId('progress-text').textContent).toBe('0 of 4 confirmed');
  });

  it('shows "2 of 2 confirmed" for a finished two-checkpoint route', () => {
    const { getByRole } = render(<ProgressIndicator confirmed={2} total={2} />);
    expect(getByRole('progressbar').getAttribute('aria-valuetext')).toBe('2 of 2 confirmed');
  });
});

describe('Property 19: Progress display accuracy', () => {
  // **Validates: Requirements 10.4**
  it('shows "i of N confirmed" for N checkpoints with i confirmed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 100 }).chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 0, max: n }))),
        ([total, confirmed]) => {
          const state = stateWithConfirmed(total, confirmed);
          expect(confirmedCount(state)).toBe(confirmed);

          const { getByTestId, getByRole, unmount } = render(
            <ProgressIndicator confirmed={confirmedCount(state)} total={state.totalCheckpoints} />,
          );
          expect(getByTestId('progress-text').textContent).toBe(formatProgress(confirmed, total));
          expect(getByTestId('progress-text').textContent).toBe(`${confirmed} of ${total} confirmed`);
          const bar = getByRole('progressbar');
          expect(bar.getAttribute('aria-valuenow')).toBe(String(confirmed));
          expect(bar.getAttribute('aria-valuemax')).toBe(String(total));
          unmount();
        },
      ),
      { numRuns: 100 },
    );
  });
});
