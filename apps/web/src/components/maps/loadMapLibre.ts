// Lazy loader for MapLibre GL JS (Requirement 23.8). The dynamic import keeps
// maplibre-gl and its CSS in their own chunk, fetched only when a geographic
// map is first shown. Nothing here prefetches or caches tiles (Requirement 23.6).
//
// Tile and style provider: OpenFreeMap public instance (OSM-derived vector tiles).
// Its README and https://openfreemap.org/ state the public instance is free with no
// view or request limits, no registration and no API keys; terms at
// https://openfreemap.org/tos/ (as-is, no warranty). Attribution follows the
// OpenFreeMap / OpenMapTiles / OpenStreetMap (ODbL) requirements, see MAP_ATTRIBUTION.
// Hosts contacted at runtime: tiles.openfreemap.org (style JSON, vector tiles, glyphs, sprites).

export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export const MAP_ATTRIBUTION = [
  { text: 'OpenFreeMap', href: 'https://openfreemap.org' },
  { text: '© OpenMapTiles', href: 'https://www.openmaptiles.org/' },
  { text: 'Data from OpenStreetMap', href: 'https://www.openstreetmap.org/copyright' },
] as const;

export type MapLibreModule = typeof import('maplibre-gl');

// MapLibre 6 finds its worker next to its own module URL (import.meta.url). Once Vite bundles it into a hashed chunk
// that file does not exist and every map fails with "Worker failed to load". Ship the self-contained worker as its own
// same-origin asset and point MapLibre at it. The asset name starts with maplibre-gl-, so it is kept out of the precache.

let pending: Promise<MapLibreModule> | null = null;

export function loadMapLibre(): Promise<MapLibreModule> {
  if (!pending) {
    pending = Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
      import('maplibre-gl/dist/maplibre-gl.css'),
    ])
      .then(([mod, worker]) => {
        mod.setWorkerUrl(new URL(worker.default, window.location.href).href);
        return mod;
      })
      .catch((err: unknown) => {
        pending = null; // allow a later retry
        throw err;
      });
  }
  return pending;
}
