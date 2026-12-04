import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeGeolocation, removeGeolocation, type FakeGeo } from '../geo/testGeolocation';
import { COORDINATE_ERROR, DENIED_MESSAGE, LocationConsent } from './LocationConsent';

let fake: FakeGeo | null = null;
afterEach(() => {
  cleanup();
  fake?.restore();
  fake = null;
  removeGeolocation();
});

const setup = () => {
  const props = { onConsentedFix: vi.fn(), onManualPoint: vi.fn(), onDecline: vi.fn() };
  render(<LocationConsent {...props} />);
  return props;
};

describe('LocationConsent', () => {
  it('names each provider and reads nothing until the button is pressed', () => {
    fake = installFakeGeolocation('prompt');
    setup();
    expect(screen.getByText(/Geoapify/)).toBeTruthy();
    expect(screen.getByText(/OpenFreeMap/)).toBeTruthy();
    expect(fake.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('takes a single precise fix per press', async () => {
    fake = installFakeGeolocation('granted');
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    await waitFor(() => expect(p.onConsentedFix).toHaveBeenCalledTimes(1));
    expect(fake.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(fake.watchPosition).not.toHaveBeenCalled();
  });

  it('asks for confirmation when accuracy is over 100 m', async () => {
    fake = installFakeGeolocation('granted');
    fake.nextCurrent = { position: { lat: 6.5, lng: 3.3, accuracy: 250 } };
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    await screen.findByTestId('accuracy-confirm');
    expect(p.onConsentedFix).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use anyway' }));
    expect(p.onConsentedFix).toHaveBeenCalledWith(expect.objectContaining({ accuracyM: 250 }));
  });

  it('denial keeps the manual coordinate entry working', async () => {
    fake = installFakeGeolocation('granted');
    fake.nextCurrent = { code: 1 };
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect((await screen.findByTestId('consent-failure')).textContent).toBe(DENIED_MESSAGE);
    expect(p.onConsentedFix).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '91' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use these coordinates' }));
    expect(screen.getByText(COORDINATE_ERROR)).toBeTruthy();
    expect(p.onManualPoint).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '6.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use these coordinates' }));
    expect(p.onManualPoint).toHaveBeenCalledWith({ lat: 6.5, lng: 3 });
  });

  it('"Not now" declines without reading the position', () => {
    fake = installFakeGeolocation('prompt');
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(p.onDecline).toHaveBeenCalled();
    expect(fake.getCurrentPosition).not.toHaveBeenCalled();
  });
});
