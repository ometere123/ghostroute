import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { AdventureMap, type MapCheckpoint } from './AdventureMap';
import { GhostCheckpoint } from './GhostCheckpoint';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

const checkpoints: MapCheckpoint[] = ['the blue gate', 'a kiosk', 'a mango tree', 'the church'].map((d, i) => ({
  id: `cp-${i}`,
  landmarkCues: [{ description: d }],
}));

function confirmOne(container: HTMLElement, rerender: (ui: JSX.Element) => void): void {
  rerender(<AdventureMap routeId="r1" checkpoints={checkpoints} currentIndex={2} />);
  void container;
}

describe('illustration motion', () => {
  it('draws the newly travelled path segment and pulses its node when a checkpoint is confirmed', () => {
    stubReducedMotion(false);
    const { container, rerender } = render(<AdventureMap routeId="r1" checkpoints={checkpoints} currentIndex={1} />);
    expect(container.querySelector('[data-draw="true"]')).toBeNull();
    confirmOne(container, rerender);
    expect(container.querySelectorAll('[data-draw="true"]')).toHaveLength(1);
    expect(container.querySelector('.gr-draw')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="node-pulse"]')).toHaveLength(1);
  });

  it('shimmers and floats ghosts when motion is allowed', () => {
    stubReducedMotion(false);
    const { container } = render(<GhostCheckpoint variant="uncertain" />);
    expect(container.querySelector('.gr-ghost-shimmer')).not.toBeNull();
    expect(container.querySelector('animateTransform')).not.toBeNull();
  });

  it('has a global prefers-reduced-motion rule that disables every animation and hides the pulse', () => {
    const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/animation:\s*none\s*!important/);
    expect(block).toMatch(/\.gr-node-pulse\s*{\s*display:\s*none/);
  });

  it('turns off the path draw, node pulse, ghost shimmer and ghost float under prefers-reduced-motion', () => {
    stubReducedMotion(true);
    const map = render(<AdventureMap routeId="r1" checkpoints={checkpoints} currentIndex={1} />);
    confirmOne(map.container, map.rerender);
    expect(map.container.querySelector('.gr-draw')).toBeNull();
    expect(map.container.querySelector('[data-draw]')).toBeNull();
    expect(map.container.querySelector('[data-testid="node-pulse"]')).toBeNull();
    expect(map.container.querySelector('.gr-ghost-shimmer')).toBeNull();
    map.unmount();

    const ghost = render(<GhostCheckpoint variant="stale" />);
    expect(ghost.container.querySelector('.gr-ghost-shimmer')).toBeNull();
    expect(ghost.container.querySelector('animateTransform')).toBeNull();
  });
});
