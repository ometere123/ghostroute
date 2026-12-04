import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECOVERY_FALLBACK_MESSAGE } from '@ghostroute/core';
import { DemoJourney, DEMO_LABEL, DEMO_NOT_SENT_MESSAGE, START_REAL_ROUTE_LABEL } from './DemoJourney';

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('DemoJourney', () => {
  it('labels the demo as synthetic and shows one checkpoint at a time', () => {
    render(<DemoJourney onStartRealRoute={() => {}} />);
    expect(screen.getAllByText(DEMO_LABEL).length).toBeGreaterThan(0);
    click('Start');
    expect(screen.getByTestId('demo-instruction').textContent).toMatch(/mango tree/);
    expect(screen.queryByText(/kiosk with the red awning/i)).toBeNull();
  });

  it('walks the whole demo with no fetch, and only leaves via the explicit button', () => {
    const onStart = vi.fn();
    render(<DemoJourney onStartRealRoute={onStart} />);
    click('Start');
    click(/I'm here/);
    // Clarification gates checkpoint 2.
    const here = screen.getByRole('button', { name: /I'm here/ }) as HTMLButtonElement;
    expect(here.disabled).toBe(true);
    click('The blue gate');
    click(/I'm here/);
    // Uncertainty and author recovery at checkpoint 3.
    click(/can't find it/i);
    expect(screen.getByTestId('recovery-text').textContent).not.toBe(RECOVERY_FALLBACK_MESSAGE);
    // Report stays local.
    click('Report a problem');
    fireEvent.click(screen.getByLabelText('Missing Landmark'));
    click('Save demo report');
    expect(screen.getByTestId('demo-report-status').textContent).toBe(DEMO_NOT_SENT_MESSAGE);
    click('Done');
    click('I found it');
    expect(screen.getByTestId('demo-end')).toBeTruthy();
    expect(onStart).not.toHaveBeenCalled();
    click(START_REAL_ROUTE_LABEL);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the start option on exit and waits for the click', () => {
    const onStart = vi.fn();
    render(<DemoJourney onStartRealRoute={onStart} />);
    click('Exit demo');
    expect(screen.getByRole('button', { name: START_REAL_ROUTE_LABEL })).toBeTruthy();
    expect(onStart).not.toHaveBeenCalled();
  });
});
