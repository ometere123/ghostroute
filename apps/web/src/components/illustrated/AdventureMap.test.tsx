import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdventureMap, MAP_CAPTION, type MapCheckpoint } from './AdventureMap';
import { computeLayout } from './adventureMapLayout';

afterEach(cleanup);

function makeCheckpoints(n: number): MapCheckpoint[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `cp-${i}`,
    landmarkCues: [{ description: ['the blue gate', 'a kiosk', 'the church', 'a mango tree'][i % 4] as string }],
  }));
}

function nodeNumbers(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll('[data-checkpoint-index] [data-node-number]')).map((n) =>
    Number(n.getAttribute('data-node-number')),
  );
}

describe('AdventureMap', () => {
  it('shows the not-to-scale caption', () => {
    render(<AdventureMap routeId="r1" checkpoints={makeCheckpoints(3)} />);
    expect(screen.getByText(MAP_CAPTION)).toBeTruthy();
    expect(MAP_CAPTION).toMatch(/not to scale/i);
  });

  it('exposes role=img with a summary and an ordered list of steps', () => {
    const { container } = render(
      <AdventureMap routeId="r1" routeName="Market run" checkpoints={makeCheckpoints(3)} currentIndex={1} />,
    );
    const svg = screen.getByRole('img');
    expect(svg.getAttribute('aria-label')).toContain('3 checkpoints');
    expect(svg.getAttribute('aria-label')).toContain('Market run');
    const items = container.querySelectorAll('ol > li');
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toContain('Checkpoint 1 of 3');
    expect(items[0]?.textContent).toContain('confirmed');
    expect(items[1]?.textContent).toContain('current checkpoint');
    expect(items[2]?.textContent).toContain('destination');
  });

  it('draws ghosts for uncertain and reported checkpoints with a text label', () => {
    const { container } = render(
      <AdventureMap
        routeId="r2"
        checkpoints={makeCheckpoints(4)}
        statuses={['confirmed', 'uncertain', 'reported', 'pending']}
      />,
    );
    const labels = Array.from(container.querySelectorAll('svg text')).map((t) => t.textContent);
    expect(labels).toContain('Uncertain');
    expect(labels).toContain('Reported');
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('2 with an uncertain or reported landmark');
  });

  it('colours travelled path segments', () => {
    const { container } = render(<AdventureMap routeId="r3" checkpoints={makeCheckpoints(4)} currentIndex={2} />);
    const flags = Array.from(container.querySelectorAll('[data-segment-travelled]')).map((g) =>
      g.getAttribute('data-segment-travelled'),
    );
    expect(flags).toEqual(['true', 'true', 'false']);
  });

  it('never previews future checkpoints in traveler mode', () => {
    const { container } = render(
      <AdventureMap routeId="r4" checkpoints={makeCheckpoints(6)} currentIndex={1} hideFuture />,
    );
    expect(nodeNumbers(container)).toEqual([1, 2]);
    expect(container.querySelectorAll('ol > li')).toHaveLength(2);
    expect(container.textContent).not.toContain('destination');
  });

  it('renders the 2 and 100 checkpoint extremes', () => {
    for (const n of [2, 100]) {
      const { container, unmount } = render(<AdventureMap routeId="edge" checkpoints={makeCheckpoints(n)} />);
      expect(nodeNumbers(container)).toHaveLength(n);
      unmount();
    }
  });

  // Supporting test (not one of the 31 named correctness properties).
  // One mounted tree is reused across runs (rerender) for the node-order check, and determinism is
  // checked with two static renders (no DOM, no effects) instead of mounting two trees per run.
  // The 2 and 100 extremes are covered by the example test above, so generated N stays at 2..30.
  it('renders N nodes in array order and is deterministic per route id (2..30)', () => {
    const { container, rerender } = render(<AdventureMap routeId="seed" checkpoints={makeCheckpoints(2)} />);
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 30 }), fc.uuid(), (n, routeId) => {
        const cps = makeCheckpoints(n);
        rerender(<AdventureMap routeId={routeId} checkpoints={cps} />);
        expect(nodeNumbers(container)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
        const html1 = renderToStaticMarkup(<AdventureMap routeId={routeId} checkpoints={cps} />);
        const html2 = renderToStaticMarkup(<AdventureMap routeId={routeId} checkpoints={makeCheckpoints(n)} />);
        expect(html2).toBe(html1);
      }),
      { numRuns: 100 },
    );
  });
});

describe('computeLayout', () => {
  it('is deterministic and varies by seed', () => {
    expect(computeLayout('abc', 12)).toEqual(computeLayout('abc', 12));
    expect(computeLayout('abc', 12).segments).not.toEqual(computeLayout('abd', 12).segments);
  });

  it('keeps every node inside the viewBox', () => {
    const l = computeLayout('bounds', 100);
    for (const p of l.nodes) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(l.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(l.height);
    }
  });
});
