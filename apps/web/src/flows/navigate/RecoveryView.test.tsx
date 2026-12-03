import { RECOVERY_FALLBACK_MESSAGE } from '@ghostroute/core';
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecoveryView } from './RecoveryView';

afterEach(cleanup);

const noop = () => undefined;
const DIRECTIONAL = /\b(left|right|north|south|east|west|straight|turn|ahead|forward|behind|upward|downward|clockwise|u-turn)\b/i;

describe('RecoveryView', () => {
  it('shows the exact fallback message when the author wrote nothing', () => {
    const { getByTestId } = render(<RecoveryView checkpoint={{}} onConfirm={noop} onBack={noop} />);
    expect(getByTestId('recovery-text').textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
    expect(RECOVERY_FALLBACK_MESSAGE).toBe(
      'The author has not provided recovery instructions for this step. Consider contacting the person who shared this route.',
    );
  });

  it('keeps "I found it" and "Go back" available and wired, and shows the ghost', () => {
    const onConfirm = vi.fn();
    const onBack = vi.fn();
    const { getByRole } = render(
      <RecoveryView checkpoint={{ recoveryInstructions: 'Ask at the kiosk.' }} onConfirm={onConfirm} onBack={onBack} />,
    );
    fireEvent.click(getByRole('button', { name: 'I found it' }));
    fireEvent.click(getByRole('button', { name: 'Go back' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(getByRole('img', { name: /Ghost checkpoint/ })).toBeTruthy();
  });
});

describe('Property 20: Recovery instruction display invariant', () => {
  // **Validates: Requirements 11.1, 11.2, 11.3**
  const authorText = fc.string({ minLength: 1, maxLength: 300 }).filter((s) => s.trim().length > 0);
  const blank = fc.oneof(fc.constant(undefined), fc.constant(''), fc.stringOf(fc.constantFrom(' ', '\t', '\n'), { maxLength: 8 }));

  it('shows exactly the author text when it exists, and keeps confirm and back available', () => {
    fc.assert(
      fc.property(authorText, (text) => {
        const { getByTestId, getByRole, queryByText, unmount } = render(
          <RecoveryView checkpoint={{ recoveryInstructions: text }} onConfirm={noop} onBack={noop} />,
        );
        expect(getByTestId('recovery-text').textContent).toBe(text);
        expect(queryByText(RECOVERY_FALLBACK_MESSAGE)).toBeNull();
        expect((getByRole('button', { name: 'I found it' }) as HTMLButtonElement).disabled).toBe(false);
        expect((getByRole('button', { name: 'Go back' }) as HTMLButtonElement).disabled).toBe(false);
        unmount();
      }),
      { numRuns: 100 },
    );
  });

  it('shows exactly the fallback message when there is no author text, with no directional words besides it', () => {
    fc.assert(
      fc.property(blank, (text) => {
        const checkpoint = text === undefined ? {} : { recoveryInstructions: text };
        const { getByTestId, getByRole, container, unmount } = render(
          <RecoveryView checkpoint={checkpoint} onConfirm={noop} onBack={noop} />,
        );
        expect(getByTestId('recovery-text').textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
        const everythingElse = (container.textContent ?? '').replace(RECOVERY_FALLBACK_MESSAGE, '');
        expect(everythingElse).not.toMatch(DIRECTIONAL);
        expect(RECOVERY_FALLBACK_MESSAGE).not.toMatch(DIRECTIONAL);
        expect((getByRole('button', { name: 'I found it' }) as HTMLButtonElement).disabled).toBe(false);
        unmount();
      }),
      { numRuns: 100 },
    );
  });
});
