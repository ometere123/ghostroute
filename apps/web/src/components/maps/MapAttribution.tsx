// Always-visible map credit line, shared by the geographic map and the anchor picker (OpenFreeMap / OpenMapTiles /
// OpenStreetMap terms). Ocean blue ink on white passes AA; see styles/contrast.test.ts.
import { MAP_ATTRIBUTION } from './loadMapLibre';

/** Sticker frame for a map canvas. Shared so every map looks the same. */
export const MAP_FRAME_CLASS =
  'w-full overflow-hidden rounded-2xl border-[3px] border-inkCharcoal bg-oceanBlue-tint shadow-sticker';

export function MapAttribution({ className = '', geoapify = false }: { className?: string; geoapify?: boolean }) {
  return (
    <p
      className={`inline-block max-w-full break-words rounded-full border-2 border-inkCharcoal bg-paper px-3 py-1 text-sm leading-snug text-inkCharcoal ${className}`}
      data-testid="map-attribution"
    >
      <span className="font-bold">Map: </span>
      {MAP_ATTRIBUTION.map((a, i) => (
        <span key={a.href}>
          {i > 0 ? ' · ' : ''}
          <a href={a.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-oceanBlue-ink underline underline-offset-2">
            {a.text}
          </a>
        </span>
      ))}
      {geoapify ? (
        <span data-testid="geoapify-attribution">
          {' · '}
          <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" className="font-semibold text-oceanBlue-ink underline underline-offset-2">
            Powered by Geoapify
          </a>
        </span>
      ) : null}
    </p>
  );
}
