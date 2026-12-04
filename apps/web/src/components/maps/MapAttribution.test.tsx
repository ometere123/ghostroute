import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MapAttribution } from './MapAttribution';

afterEach(cleanup);

describe('MapAttribution', () => {
  it('omits Geoapify credit by default', () => {
    render(<MapAttribution />);
    expect(screen.queryByText('Powered by Geoapify')).toBeNull();
  });

  it('shows "Powered by Geoapify" beside the OpenStreetMap credit for geo results', () => {
    render(<MapAttribution geoapify />);
    expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
    expect(screen.getByTestId('map-attribution').textContent).toMatch(/OpenStreetMap/);
  });
});
