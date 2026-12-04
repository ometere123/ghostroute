import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { hashAnchoredCheckpoints, MAX_CHECKPOINTS, RouteDraftSchema, RoutedPathSchema } from '@ghostroute/core';
import { toGeoDraft } from './toGeoDraft';

const NOW = '2026-01-01T00:00:00.000Z';
const coord = fc.record({ lat: fc.double({ min: -90, max: 90, noNaN: true }), lng: fc.double({ min: -180, max: 180, noNaN: true }) });
const step = fc.record(
  { instruction: fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,40}$/), provenance: fc.constant('provider' as const), coordinate: coord },
  { requiredKeys: ['instruction', 'provenance'] },
);
const routeArb = fc.record({
  distanceM: fc.nat(100000),
  durationS: fc.nat(100000),
  geometry: fc.array(coord, { minLength: 2, maxLength: 10 }),
  legs: fc.array(fc.record({ steps: fc.array(step, { maxLength: 60 }) }), { maxLength: 4 }),
});

function make(route: Parameters<typeof toGeoDraft>[0]['route'], n = { i: 0 }) {
  return toGeoDraft({ route, mode: 'walk', attribution: 'Powered by Geoapify', now: NOW, newId: () => `00000000-0000-4000-8000-${String(n.i++).padStart(12, '0')}` });
}

describe('toGeoDraft', () => {
  // Property 51: Geo-draft conversion invents neither provenance nor cues
  // **Validates: Requirements 5.2, 5.3, 5.6**
  it('Property 51: provider provenance only, no invented cues, anchors equal provider coordinates', () => {
    fc.assert(
      fc.property(routeArb, (route) => {
        const r = make(route);
        const sourceSteps = route.legs.flatMap((l) => l.steps).filter((s) => s.instruction.trim().length > 0);
        expect(RouteDraftSchema.safeParse(r.draft).success).toBe(true);
        expect(RoutedPathSchema.safeParse(r.routedPath).success).toBe(true);
        expect(r.draft.checkpoints.length).toBe(Math.min(sourceSteps.length, MAX_CHECKPOINTS));
        expect(r.providerTextCheckpointIds).toEqual(r.draft.checkpoints.map((c) => c.id));
        for (const c of r.draft.checkpoints) {
          expect(c.landmarkCues).toEqual([]);
          if (c.anchor) expect(c.anchor.provenance).toBe('provider');
        }
        if (sourceSteps.length <= MAX_CHECKPOINTS) {
          r.draft.checkpoints.forEach((c, i) => {
            const s = sourceSteps[i]!;
            expect(c.instruction).toBe(s.instruction.trim());
            if (s.coordinate) expect(c.anchor && { lat: c.anchor.lat, lng: c.anchor.lng }).toEqual({ lat: s.coordinate.lat, lng: s.coordinate.lng });
            else expect(c.anchor).toBeUndefined();
          });
        }
        const pts = r.draft.checkpoints.map((c) => (c.anchor ? { lat: c.anchor.lat, lng: c.anchor.lng } : null));
        expect(r.routedPath.computedFor).toBe(hashAnchoredCheckpoints(pts));
        expect(r.routedPath.savedBy).toBe('author');
        expect(r.routedPath.provider).toBe('geoapify');
      }),
      { numRuns: 100 },
    );
  });

  it('merges maneuvers deterministically above the checkpoint cap, keeping order', () => {
    const steps = Array.from({ length: 130 }, (_, i) => ({ instruction: `S${i}`, provenance: 'provider' as const }));
    const route = { distanceM: 1, durationS: 1, geometry: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], legs: [{ steps }] };
    const a = make(route);
    expect(a.draft.checkpoints.length).toBe(MAX_CHECKPOINTS);
    expect(a.draft.checkpoints[0]!.instruction).toBe('S0 S1');
    expect(make(route).draft.checkpoints.map((c) => c.instruction)).toEqual(a.draft.checkpoints.map((c) => c.instruction));
  });

  it('gives no anchors and an empty-hash path when the provider sent no maneuver coordinates', () => {
    const route = { distanceM: 5, durationS: 5, geometry: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], legs: [{ steps: [{ instruction: 'Head north', provenance: 'provider' as const }] }] };
    const r = make(route);
    expect(r.draft.checkpoints[0]!.anchor).toBeUndefined();
    expect(r.routedPath.computedFor).toBe(hashAnchoredCheckpoints([]));
  });
});
