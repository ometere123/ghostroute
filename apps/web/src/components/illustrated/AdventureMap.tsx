import type { Checkpoint } from '@ghostroute/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GhostShape } from './GhostCheckpoint';
import { LANDMARK_KIND_LABELS, LandmarkShape, landmarkKindFromText } from './IllustratedLandmark';
import { RouteMapNode, NODE_LABELS, type RouteMapNodeKind } from './RouteMapNode';
import { CompassRoseShape } from './CompassRose';
import { computeLayout } from './adventureMapLayout';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export type MapCheckpointStatus = 'pending' | 'confirmed' | 'current' | 'uncertain' | 'reported' | 'blocked';

/** The map needs only ids and cue text, so any full Checkpoint is accepted. */
export type MapCheckpoint = Pick<Checkpoint, 'id'> & {
  landmarkCues: ReadonlyArray<{ description: string }>;
};

/** Below this container width the map switches to the 2-column compact layout. */
const COMPACT_BELOW_PX = 480;

export const MAP_CAPTION =
  'Schematic only: not to scale. It shows the order of checkpoints, not real streets or distances.';

export interface AdventureMapProps {
  /** Seeds the path shape so the same route always draws the same map. */
  routeId: string;
  checkpoints: readonly MapCheckpoint[];
  /** Per-checkpoint status. If omitted it is derived from currentIndex. */
  statuses?: readonly MapCheckpointStatus[];
  /** Index of the checkpoint the traveler is at. */
  currentIndex?: number;
  routeName?: string;
  /**
   * Traveler mode: draw and list only checkpoints up to currentIndex so future
   * checkpoints are never previewed.
   */
  hideFuture?: boolean;
  className?: string;
}

function deriveStatus(
  i: number,
  statuses: readonly MapCheckpointStatus[] | undefined,
  currentIndex: number | undefined,
): MapCheckpointStatus {
  const given = statuses?.[i];
  if (given) return given;
  if (currentIndex === undefined) return 'pending';
  if (i < currentIndex) return 'confirmed';
  if (i === currentIndex) return 'current';
  return 'pending';
}

function nodeKind(status: MapCheckpointStatus, i: number, total: number): RouteMapNodeKind {
  switch (status) {
    case 'current':
      return 'current';
    case 'confirmed':
      return 'confirmed';
    case 'uncertain':
    case 'reported':
      return 'uncertain';
    case 'blocked':
      return 'blocked';
    default:
      return i === 0 ? 'start' : i === total - 1 ? 'destination' : 'checkpoint';
  }
}

const STATUS_TEXT: Record<MapCheckpointStatus, string> = {
  pending: 'not reached yet',
  confirmed: 'confirmed',
  current: 'current checkpoint',
  uncertain: 'landmark uncertain',
  reported: 'landmark reported',
  blocked: 'path blocked',
};

function Flag({ x, y, kind }: { x: number; y: number; kind: 'start' | 'destination' }) {
  const fill = kind === 'start' ? 'fill-leafGreen' : 'fill-sunshine';
  return (
    <g transform={`translate(${x} ${y})`} strokeLinejoin="round" strokeLinecap="round">
      <path d="M0 14 V-24" className="stroke-inkCharcoal" strokeWidth={3} />
      <path d="M1.5 -24 H22 L17 -16 L22 -8 H1.5 Z" className={`${fill} stroke-inkCharcoal`} strokeWidth={2.5} />
      {kind === 'destination' ? (
        <path d="M8 -24 V-8 M14.5 -24 V-8" className="stroke-inkCharcoal" strokeWidth={1.5} />
      ) : null}
    </g>
  );
}

/**
 * Signature view: a deterministic, illustrated SVG schematic of a route. It
 * shows order and status only. It never implies real geography or distance.
 */
export function AdventureMap({
  routeId,
  checkpoints,
  statuses,
  currentIndex,
  routeName,
  hideFuture = false,
  className = '',
}: AdventureMapProps) {
  const reduced = usePrefersReducedMotion();
  const total = checkpoints.length;
  const visibleCount =
    hideFuture && currentIndex !== undefined ? Math.min(total, Math.max(0, currentIndex) + 1) : total;
  const items = checkpoints.slice(0, visibleCount);
  // Narrow containers (phones) get a 2-column layout that fits the whole route without sideways scrolling.
  const regionRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const region = regionRef.current;
    if (!region) return undefined;
    const measure = () => {
      const w = region.clientWidth;
      if (w > 0) setCompact(w < COMPACT_BELOW_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(region);
    return () => ro.disconnect();
  }, []);
  const layout = computeLayout(routeId, Math.max(1, items.length), compact);
  const states = items.map((_, i) => deriveStatus(i, statuses, currentIndex));
  const isTravelled = (i: number): boolean => states[i] === 'confirmed' || (currentIndex !== undefined && i < currentIndex);
  const segmentCount = Math.max(0, items.length - 1);
  let travelledCount = 0;
  for (let i = 0; i < segmentCount; i += 1) if (isTravelled(i)) travelledCount += 1;
  // The segment (and its starting node) that became travelled since the last render animates once.
  const [justConfirmed, setJustConfirmed] = useState(-1);
  const prevTravelled = useRef(travelledCount);
  useEffect(() => {
    if (travelledCount > prevTravelled.current) setJustConfirmed(travelledCount - 1);
    else if (travelledCount < prevTravelled.current) setJustConfirmed(-1);
    prevTravelled.current = travelledCount;
  }, [travelledCount]);
  // On narrow screens the map scrolls sideways inside its own region. Keep the current checkpoint in view.
  const focusIndex = currentIndex === undefined ? -1 : Math.min(Math.max(0, currentIndex), items.length - 1);
  useEffect(() => {
    const region = regionRef.current;
    const svg = region?.querySelector('svg');
    const node = focusIndex >= 0 ? layout.nodes[focusIndex] : undefined;
    if (!region || !svg || !node) return;
    const x = (node.x / layout.width) * svg.getBoundingClientRect().width;
    region.scrollLeft = Math.max(0, x - region.clientWidth / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex, routeId, compact]);
  const ghostCount = states.filter((s) => s === 'uncertain' || s === 'reported').length;

  const label =
    `Schematic adventure map${routeName ? ` of ${routeName}` : ''}: ` +
    `${items.length} checkpoint${items.length === 1 ? '' : 's'} in order` +
    (hideFuture && visibleCount < total ? ' so far' : '') +
    (ghostCount > 0 ? `, ${ghostCount} with an uncertain or reported landmark` : '') +
    '. The ordered list of steps follows.';

  const captionId = `adventure-map-caption-${routeId}`;
  const lastIndex = items.length - 1;
  const showDestination = visibleCount === total && items.length >= 2;

  return (
    <figure className={`m-0 ${className}`} data-testid="adventure-map">
      <div
        ref={regionRef}
        role="region"
        aria-label="Adventure map, scrolls sideways on small screens"
        tabIndex={0}
        className="overflow-x-auto rounded-2xl border-[3px] border-inkCharcoal bg-warmCream"
      >
        <svg
          role="img"
          aria-label={label}
          aria-describedby={captionId}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          preserveAspectRatio="xMidYMin meet"
          className="block h-auto w-full"
          style={compact ? undefined : { minWidth: 640 }}
          data-testid="adventure-map-svg"
        >
          <rect width={layout.width} height={layout.height} className="fill-warmCream" />
          {layout.grass.map((g, i) => (
            <ellipse key={`g${i}`} cx={g.x} cy={g.y} rx={g.rx} ry={g.ry} className="fill-leafGreen" opacity={0.16} />
          ))}

          <g aria-hidden="true" data-testid="map-decor">
          {layout.decor.map((d, i) => (
            <g
              key={`d${i}`}
              transform={`translate(${d.x - d.size / 2} ${d.y - d.size / 2}) scale(${d.size / 48})`}
              opacity={0.4}
            >
              {d.kind === 'pond' ? (
                <g>
                  <ellipse cx={24} cy={24} rx={32} ry={18} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2.5} />
                  <path d="M10 22 Q16 18 22 22 M26 28 Q32 24 38 28" fill="none" className="stroke-warmCream" strokeWidth={2.5} strokeLinecap="round" />
                </g>
              ) : (
                <LandmarkShape kind={d.kind} />
              )}
            </g>
          ))}
          </g>

          <g fill="none" strokeLinecap="round">
            {layout.segments.slice(0, Math.max(0, items.length - 1)).map((d, i) => (
              <path key={`o${i}`} d={d} className="stroke-inkCharcoal" strokeWidth={17} />
            ))}
            {layout.segments.slice(0, Math.max(0, items.length - 1)).map((d, i) => {
              const travelled = isTravelled(i);
              const draw = travelled && !reduced && i === justConfirmed;
              return (
                <g key={`p${i}`} data-segment-travelled={travelled ? 'true' : 'false'}>
                  <path
                    key={draw ? `draw-${travelledCount}` : 'static'}
                    d={d}
                    pathLength={1}
                    className={`${travelled ? 'stroke-leafGreen' : 'stroke-sunshine'}${draw ? ' gr-draw' : ''}`}
                    strokeWidth={11}
                    data-draw={draw ? 'true' : undefined}
                  />
                  <path
                    d={d}
                    className="stroke-warmCream"
                    strokeWidth={2.5}
                    strokeDasharray={travelled ? undefined : '2 9'}
                    opacity={travelled ? 0.7 : 1}
                  />
                </g>
              );
            })}
          </g>

          <g transform={`translate(${layout.width - 68} 10)`}>
            <g transform="scale(0.8)" aria-hidden="true">
              <CompassRoseShape />
            </g>
          </g>

          {items.map((cp, i) => {
            const p = layout.nodes[i] as { x: number; y: number };
            const side = i % 2 === 0 ? 1 : -1;
            const status = states[i] as MapCheckpointStatus;
            const cueText = cp.landmarkCues[0]?.description ?? '';
            const kind = landmarkKindFromText(cueText);
            const isGhost = status === 'uncertain' || status === 'reported';
            return (
              <g key={cp.id} data-checkpoint-index={i}>
                <g transform={`translate(${p.x + side * 50} ${p.y - 44})`}>
                  <circle r={26} className="fill-warmCream stroke-inkCharcoal" strokeWidth={2.5} />
                  <g transform="translate(-19 -19) scale(0.79)">
                    <LandmarkShape kind={kind} />
                  </g>
                </g>
                {i === 0 ? <Flag x={p.x - side * 34} y={p.y - 24} kind="start" /> : null}
                {showDestination && i === lastIndex ? (
                  <Flag x={p.x - side * 34} y={p.y - 24} kind="destination" />
                ) : null}
                {isGhost ? (
                  <g transform={`translate(${p.x - side * 62 - 21} ${p.y + 10 - 21}) scale(0.66)`}>
                    <GhostShape variant={status === 'reported' ? 'reported' : 'uncertain'} animate={!reduced} />
                  </g>
                ) : null}
                <RouteMapNode
                  number={i + 1}
                  x={p.x}
                  y={p.y}
                  kind={nodeKind(status, i, showDestination ? total : Number.MAX_SAFE_INTEGER)}
                  label={status === 'reported' ? 'Reported' : undefined}
                  pulse={!reduced && i === justConfirmed}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <figcaption id={captionId} className="mt-2 text-base text-inkCharcoal">
        {MAP_CAPTION}
      </figcaption>

      <ol className="sr-only" aria-label="Route steps in order">
        {items.map((cp, i) => {
          const cue = cp.landmarkCues[0]?.description;
          const status = states[i] as MapCheckpointStatus;
          return (
            <li key={cp.id}>
              {`Checkpoint ${i + 1} of ${visibleCount === total ? total : `${visibleCount} so far`}`}
              {i === 0 ? ', start' : ''}
              {showDestination && i === lastIndex ? ', destination' : ''}
              {cue ? `. ${LANDMARK_KIND_LABELS[landmarkKindFromText(cue)]}: ${cue}` : ''}
              {`. Status: ${STATUS_TEXT[status]} (${NODE_LABELS[nodeKind(status, i, total)]}).`}
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

