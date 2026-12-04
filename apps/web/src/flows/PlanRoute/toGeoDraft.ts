// Geo_Draft conversion (geo-discovery 7.1). Pure: ids and time come in as arguments, no I/O.
//
// Turns a provider route into a RouteDraft the author then finishes in the Route_Editor.
//  - One checkpoint per provider maneuver, in order. The instruction is the provider's text, verbatim.
//    `providerTextCheckpointIds` lists those checkpoints so the UI can label the text "from Geoapify".
//  - An anchor is set ONLY when the maneuver carries a provider coordinate. It is copied as {lat, lng}
//    with provenance 'provider'. Nothing is interpolated from the geometry or guessed.
//    Anchor schema needs source and accuracy: source is 'provider' (a point the provider gave, not a device fix) and
//    accuracyM is the widest accepted value because the provider gives no accuracy.
//  - landmarkCues is always EMPTY. The author must add cues, so the Publish Gate still blocks the draft.
//  - Origin and destination get no checkpoint of their own: the provider gives them no instruction text.
//  - routedPath.computedFor = hashAnchoredCheckpoints over the anchored checkpoints in draft order,
//    savedBy 'author', provider 'geoapify', with the supplied attribution.
//  - Caps: at most MAX_CHECKPOINTS checkpoints. If there are more maneuvers, consecutive maneuvers are
//    merged into evenly sized groups (earlier groups get the extra one). A merged checkpoint joins the
//    provider texts with a space, in order, and takes the first maneuver's coordinate. Text over
//    MAX_INSTRUCTION_LENGTH is cut at the limit. Deterministic: same input, same output.
import { hashAnchoredCheckpoints, MAX_ANCHOR_ACCURACY_M, MAX_CHECKPOINTS, MAX_INSTRUCTION_LENGTH } from '@ghostroute/core';
import type { Coordinate, GeographicAnchor, NormalizedRoute, RouteDraft, RoutedPath } from '@ghostroute/core';

/** A provider maneuver. `coordinate` is the provider's point for it, when the provider gave one. */
export interface ProviderManeuver {
  instruction: string;
  provenance: 'provider';
  coordinate?: Coordinate;
}

export interface ToGeoDraftInput {
  route: Pick<NormalizedRoute, 'distanceM' | 'durationS' | 'geometry'> & {
    legs: Array<{ steps: ProviderManeuver[] }>;
  };
  mode: 'walk' | 'drive';
  attribution: string;
  /** ISO date-time, supplied by the caller. */
  now: string;
  /** Supplies a fresh UUID per checkpoint. */
  newId: () => string;
}

export interface GeoDraftResult {
  draft: RouteDraft;
  routedPath: RoutedPath;
  /** Checkpoint ids whose instruction is provider text (all of them). */
  providerTextCheckpointIds: string[];
}

interface Maneuver {
  instruction: string;
  coordinate?: Coordinate;
}

function flatten(route: ToGeoDraftInput['route']): Maneuver[] {
  const out: Maneuver[] = [];
  for (const leg of route.legs) {
    for (const s of leg.steps) {
      const text = s.instruction.trim();
      if (text.length === 0) continue;
      out.push(s.coordinate ? { instruction: text, coordinate: s.coordinate } : { instruction: text });
    }
  }
  return out;
}

/** Merge consecutive maneuvers into at most `max` groups of near-equal size. */
function mergeToCap(items: Maneuver[], max: number): Maneuver[] {
  if (items.length <= max) return items;
  const base = Math.floor(items.length / max);
  const extra = items.length % max;
  const out: Maneuver[] = [];
  let at = 0;
  for (let g = 0; g < max; g += 1) {
    const size = base + (g < extra ? 1 : 0);
    const group = items.slice(at, at + size);
    at += size;
    const first = group[0] as Maneuver;
    const text = group.map((m) => m.instruction).join(' ').slice(0, MAX_INSTRUCTION_LENGTH);
    out.push(first.coordinate ? { instruction: text, coordinate: first.coordinate } : { instruction: text });
  }
  return out;
}

export function toGeoDraft(input: ToGeoDraftInput): GeoDraftResult {
  const maneuvers = mergeToCap(flatten(input.route), MAX_CHECKPOINTS);
  const checkpoints = maneuvers.map((m) => {
    const anchor: GeographicAnchor | undefined = m.coordinate
      ? {
          lat: m.coordinate.lat,
          lng: m.coordinate.lng,
          accuracyM: MAX_ANCHOR_ACCURACY_M,
          capturedAt: input.now,
          source: 'provider',
          provenance: 'provider',
        }
      : undefined;
    return {
      id: input.newId(),
      instruction: m.instruction.slice(0, MAX_INSTRUCTION_LENGTH),
      landmarkCues: [],
      ...(anchor ? { anchor } : {}),
    };
  });
  const computedFor = hashAnchoredCheckpoints(checkpoints.map((c) => (c.anchor ? { lat: c.anchor.lat, lng: c.anchor.lng } : null)));
  return {
    draft: { checkpoints, landmarks: [], clarificationQuestions: [] },
    routedPath: {
      mode: input.mode,
      distanceM: input.route.distanceM,
      durationS: input.route.durationS,
      geometry: input.route.geometry,
      computedFor,
      provider: 'geoapify',
      savedBy: 'author',
      attribution: input.attribution,
      computedAt: input.now,
    },
    providerTextCheckpointIds: checkpoints.map((c) => c.id),
  };
}
