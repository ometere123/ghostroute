import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { GhostCheckpoint } from './GhostCheckpoint';
import { CompassRose } from './CompassRose';
import { AdventureCard } from './AdventureCard';
import { RouteMapNode, type RouteMapNodeKind } from './RouteMapNode';
import { IllustratedLandmark, landmarkKindFromText, type LandmarkKind } from './IllustratedLandmark';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe('GhostCheckpoint', () => {
  it.each([
    ['uncertain', 'Uncertain landmark'],
    ['reported', 'Reported missing'],
    ['stale', 'May have changed'],
  ] as const)('%s variant has role=img, aria-label and a visible text label', (variant, text) => {
    const { container } = render(<GhostCheckpoint variant={variant} />);
    const ghost = screen.getByRole('img');
    expect(ghost.getAttribute('aria-label')).toContain(text);
    expect(container.textContent).toContain(text);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('floats when motion is allowed', () => {
    stubReducedMotion(false);
    const { container } = render(<GhostCheckpoint />);
    expect(container.querySelector('animateTransform')).not.toBeNull();
  });

  it('does not animate under prefers-reduced-motion', () => {
    stubReducedMotion(true);
    const { container } = render(<GhostCheckpoint />);
    expect(container.querySelector('animateTransform')).toBeNull();
  });
});

describe('CompassRose', () => {
  it('is decorative', () => {
    const { container } = render(<CompassRose />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('RouteMapNode', () => {
  const kinds: Array<[RouteMapNodeKind, string]> = [
    ['start', 'Start'],
    ['checkpoint', 'Ahead'],
    ['current', 'You are here'],
    ['confirmed', 'Confirmed'],
    ['uncertain', 'Uncertain'],
    ['blocked', 'Blocked'],
    ['destination', 'Destination'],
  ];
  it.each(kinds)('%s shows its number and a text label, not colour alone', (kind, label) => {
    const { container } = render(
      <svg>
        <RouteMapNode number={7} kind={kind} />
      </svg>,
    );
    const texts = Array.from(container.querySelectorAll('text')).map((t) => t.textContent);
    expect(texts).toContain('7');
    expect(texts).toContain(label);
    expect(container.querySelector('title')?.textContent).toBe(`Checkpoint 7: ${label}`);
  });
});

describe('IllustratedLandmark', () => {
  const cases: Array<[string, LandmarkKind]> = [
    ['the Redeemed church on the corner', 'church'],
    ['Central Mosque', 'mosque'],
    ['Unity Primary School', 'school'],
    ['a school gate', 'school'],
    ['big junction', 'junction'],
    ['the blue gate', 'gate'],
    ["Mr Tunde's kiosk", 'kiosk'],
    ['NNPC filling station', 'filling-station'],
    ['the bus stop', 'bus-stop'],
    ['Ojota market', 'market'],
    ['a tall mango tree', 'tree'],
    ['small bridge', 'bridge'],
    ['yellow storey building', 'building'],
    ['something unusual', 'pin'],
    ['', 'pin'],
  ];
  it.each(cases)('maps %j to %s', (text, kind) => {
    expect(landmarkKindFromText(text)).toBe(kind);
  });

  it('has a text alternative, or is hidden when decorative', () => {
    const { rerender } = render(<IllustratedLandmark text="the blue gate" />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Gate: the blue gate');
    rerender(<IllustratedLandmark text="the blue gate" decorative />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('AdventureCard', () => {
  it('renders title, content and a decorative header strip', () => {
    const { container } = render(
      <AdventureCard title="Route to the market" subtitle="Version 2">
        <p>Body</p>
      </AdventureCard>,
    );
    expect(screen.getByRole('heading', { name: 'Route to the market' })).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
    const svgs = Array.from(container.querySelectorAll('svg'));
    expect(svgs.every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true);
  });
});
