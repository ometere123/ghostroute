import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchResultList } from './SearchBox';

afterEach(cleanup);

const candidate = fc.record({
  label: fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}$/),
  placeType: fc.constantFrom('amenity', 'street', 'city', 'place'),
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lng: fc.double({ min: -180, max: 180, noNaN: true }),
});

describe('SearchBox selection', () => {
  // Property 47: No automatic selection, including a single candidate
  // **Validates: Requirements 3.4, 6.3, 6.4**
  it('Property 47: nothing is selected or confirmed without an explicit action', () => {
    fc.assert(
      fc.property(fc.array(candidate, { minLength: 1, maxLength: 20 }), (candidates) => {
        const onPick = vi.fn();
        render(<SearchResultList candidates={candidates} pickedIndex={null} activeIndex={-1} listId="l" label="Place results" onPick={onPick} />);
        const options = screen.getAllByRole('option');
        expect(options.length).toBe(candidates.length);
        for (const o of options) expect(o.getAttribute('aria-selected')).toBe('false');
        expect(onPick).not.toHaveBeenCalled();
        cleanup();
      }),
      { numRuns: 100 },
    );
  });
});
