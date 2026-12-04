/**
 * Deterministic layout for the schematic adventure map. Pure: the same
 * (seed, count) always gives the same geometry. Distances here are drawing
 * units only and carry no real-world meaning.
 */
import type { LandmarkKind } from './IllustratedLandmark';

export const MAP_WIDTH = 800;
/** Narrow containers get a 2-column map so the whole route fits without sideways scrolling. */
export const COMPACT_MAP_WIDTH = 400;
const PER_ROW = 4;
const COMPACT_PER_ROW = 2;
const ROW_HEIGHT = 185;
const TOP = 170;
const BOTTOM = 135;

export interface Point {
  x: number;
  y: number;
}

/** Scenery only. Never a building or stall, so it cannot be mistaken for a checkpoint landmark. */
export type DecorKind = Extract<LandmarkKind, 'tree' | 'pumpkin'> | 'pond';

export interface DecorItem extends Point {
  kind: DecorKind;
  size: number;
}

export interface MapLayout {
  width: number;
  height: number;
  nodes: Point[];
  /** Cubic Bézier path data for segment i, from node i to node i+1. */
  segments: string[];
  decor: DecorItem[];
  grass: Array<Point & { rx: number; ry: number }>;
}

/** FNV-1a 32-bit hash of a string. */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG. Returns a function producing floats in [0, 1). */
export function makeRng(seed: string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function computeLayout(seed: string, count: number, compact = false): MapLayout {
  const MAP_W = compact ? COMPACT_MAP_WIDTH : MAP_WIDTH;
  const PER = compact ? COMPACT_PER_ROW : PER_ROW;
  const n = Math.max(1, Math.floor(count));
  const rng = makeRng(seed);
  const rows = Math.ceil(n / PER);
  const cols = Math.min(n, PER);
  const height = TOP + (rows - 1) * ROW_HEIGHT + BOTTOM;

  const nodes: Point[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / PER);
    const c = i % PER;
    const col = row % 2 === 0 ? c : cols - 1 - c;
    const baseX = cols === 1 ? MAP_W / 2 : compact ? 90 + (col * 200) / (cols - 1) : 100 + (col * 600) / (cols - 1);
    nodes.push({
      x: r1(baseX + (rng() - 0.5) * (compact ? 24 : 50)),
      y: r1(TOP + row * ROW_HEIGHT + (rng() - 0.5) * 36),
    });
  }

  const segments: string[] = [];
  const samples: Point[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p = nodes[i] as Point;
    const q = nodes[i + 1] as Point;
    const sameRow = Math.floor(i / PER) === Math.floor((i + 1) / PER);
    let c1: Point;
    let c2: Point;
    if (sameRow) {
      const w = (i % 2 === 0 ? 1 : -1) * (28 + rng() * 22);
      c1 = { x: p.x + (q.x - p.x) * 0.4, y: p.y + w };
      c2 = { x: p.x + (q.x - p.x) * 0.6, y: q.y - w };
    } else {
      const side = Math.floor(i / PER) % 2 === 0 ? 1 : -1;
      const bulge = 80 + rng() * 30;
      c1 = { x: p.x + side * bulge, y: p.y + (q.y - p.y) * 0.15 };
      c2 = { x: q.x + side * bulge, y: q.y - (q.y - p.y) * 0.15 };
    }
    segments.push(
      `M${r1(p.x)} ${r1(p.y)} C${r1(c1.x)} ${r1(c1.y)} ${r1(c2.x)} ${r1(c2.y)} ${r1(q.x)} ${r1(q.y)}`,
    );
    for (const t of [0.2, 0.4, 0.5, 0.6, 0.8]) {
      const u = 1 - t;
      samples.push({
        x: u * u * u * p.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * q.x,
        y: u * u * u * p.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * q.y,
      });
    }
  }

  // Keep decor away from nodes, the path, landmark stickers, flags and the compass.
  const blockers: Point[] = [...nodes, ...samples];
  nodes.forEach((p, i) => {
    const s = i % 2 === 0 ? 1 : -1;
    blockers.push({ x: p.x + s * 50, y: p.y - 44 }, { x: p.x - s * 34, y: p.y - 40 });
  });

  const decor: DecorItem[] = [];
  const kinds: DecorKind[] = ['tree', 'tree', 'tree', 'pumpkin', 'pond', 'tree'];
  const wanted = rows * 6 + 4;
  for (let attempt = 0; attempt < wanted * 12 && decor.length < wanted; attempt++) {
    const cand: Point = { x: 30 + rng() * (MAP_W - 60), y: 30 + rng() * (height - 60) };
    const kind = kinds[Math.floor(rng() * kinds.length)] as DecorKind;
    const size = kind === 'pond' ? 70 : 34 + Math.floor(rng() * 14);
    if (cand.x > MAP_W - 120 && cand.y < 95) continue;
    if (blockers.some((b) => dist(b, cand) < 62)) continue;
    if (decor.some((d) => dist(d, cand) < 52)) continue;
    decor.push({ x: r1(cand.x), y: r1(cand.y), kind, size });
  }

  const grass: MapLayout['grass'] = [];
  for (let g = 0; g < rows * 3 + 2; g++) {
    grass.push({
      x: r1(rng() * MAP_W),
      y: r1(rng() * height),
      rx: r1(60 + rng() * 80),
      ry: r1(24 + rng() * 30),
    });
  }

  return { width: MAP_W, height, nodes, segments, decor, grass };
}
