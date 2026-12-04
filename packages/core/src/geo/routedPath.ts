// Routed-path staleness (geo-discovery task 1.2). Pure and synchronous: no I/O, no crypto.
// Staleness detection is not a security control, so a non-cryptographic hash is enough.

export interface AnchoredPoint {
  lat: number;
  lng: number;
}

const FNV_PRIME = 0x01000193;

/** FNV-1a over UTF-16 code units (inputs here are ASCII), 32-bit lane from the given seed. */
function fnv1a32(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h >>> 0;
}

function hex8(n: number): string {
  return n.toString(16).padStart(8, "0");
}

/** Canonical form: 6 decimals, with -0 normalised to 0. */
function fmt(n: number): string {
  const s = n.toFixed(6);
  return s === "-0.000000" ? "0.000000" : s;
}

/**
 * Hash of the ordered, anchored checkpoint coordinates. Order and value both matter. Entries
 * without a finite lat and lng (unanchored checkpoints) are skipped. Returns 16 hex characters
 * (two independent FNV-1a 32-bit lanes).
 */
export function hashAnchoredCheckpoints(
  points: readonly (AnchoredPoint | null | undefined)[],
): string {
  const parts: string[] = [];
  for (const p of points) {
    if (p == null || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    parts.push(`${fmt(p.lat)},${fmt(p.lng)}`);
  }
  const canonical = parts.join(";");
  return hex8(fnv1a32(canonical, 0x811c9dc5)) + hex8(fnv1a32(canonical, 0x9747b28c));
}

/** True when the stored computedFor hash no longer matches the current checkpoints. */
export function isRoutedPathStale(
  computedFor: string,
  currentPoints: readonly (AnchoredPoint | null | undefined)[],
): boolean {
  return computedFor !== hashAnchoredCheckpoints(currentPoints);
}
