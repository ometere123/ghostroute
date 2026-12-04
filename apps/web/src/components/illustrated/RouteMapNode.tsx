export type RouteMapNodeKind =
  | 'start'
  | 'checkpoint'
  | 'current'
  | 'confirmed'
  | 'uncertain'
  | 'blocked'
  | 'destination';

export const NODE_LABELS: Record<RouteMapNodeKind, string> = {
  start: 'Start',
  checkpoint: 'Ahead',
  current: 'Current step',
  confirmed: 'Confirmed',
  uncertain: 'Uncertain',
  blocked: 'Blocked',
  destination: 'Destination',
};

const FILL: Record<RouteMapNodeKind, string> = {
  start: 'fill-leafGreen',
  checkpoint: 'fill-warmCream',
  current: 'fill-oceanBlue',
  confirmed: 'fill-leafGreen',
  uncertain: 'fill-warmCream',
  blocked: 'fill-coral',
  destination: 'fill-sunshine',
};

function KindIcon({ kind }: { kind: RouteMapNodeKind }) {
  const common = { strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none', strokeWidth: 2 } as const;
  switch (kind) {
    case 'start':
      return <path d="M-3 4 V-4 H4 L2 -1.5 L4 1 H-3" className="stroke-inkCharcoal fill-tangerine" {...common} />;
    case 'confirmed':
      return <path d="M-3.5 0 L-1 2.8 L3.8 -2.8" className="stroke-inkCharcoal" {...common} strokeWidth={2.4} />;
    case 'current':
      return <path d="M-3 -3 L3.5 0 L-3 3 Z" className="stroke-inkCharcoal fill-inkCharcoal" {...common} />;
    case 'uncertain':
      return (
        <>
          <path d="M-2.6 -1.6 Q-2.4 -4 0 -4 Q2.6 -3.8 2.4 -1.4 Q2.2 0 0 1 V2" className="stroke-inkCharcoal" {...common} />
          <circle cx={0} cy={4.4} r={0.9} className="fill-inkCharcoal" />
        </>
      );
    case 'blocked':
      return <path d="M-3 -3 L3 3 M3 -3 L-3 3" className="stroke-inkCharcoal" {...common} strokeWidth={2.4} />;
    case 'destination':
      return <path d="M0 -4.5 L1.4 -1.4 L4.6 -1.1 L2.2 1.1 L3 4.3 L0 2.6 L-3 4.3 L-2.2 1.1 L-4.6 -1.1 L-1.4 -1.4 Z" className="stroke-inkCharcoal fill-tangerine" {...common} strokeWidth={1.4} />;
    default:
      return null;
  }
}

export interface RouteMapNodeProps {
  /** 1-based position in the route. */
  number: number;
  kind: RouteMapNodeKind;
  x?: number;
  y?: number;
  /** Show the text label under the marker. */
  showLabel?: boolean;
  /** Text label override. */
  label?: string;
  /** One-shot confirmation pulse ring. Pass false under reduced motion. */
  pulse?: boolean;
}

/**
 * Sticker-like checkpoint marker for use inside an <svg>. Status is shown by
 * fill, number, a distinct icon, and a text label, so colour is never the only cue.
 */
export function RouteMapNode({ number, kind, x = 0, y = 0, showLabel = true, label, pulse = false }: RouteMapNodeProps) {
  const text = label ?? NODE_LABELS[kind];
  const ring = kind === 'uncertain' ? 'stroke-ghostPurple' : 'stroke-inkCharcoal';
  return (
    <g transform={`translate(${x} ${y})`} data-node-kind={kind} data-node-number={number}>
      <title>{`Checkpoint ${number}: ${text}`}</title>
      {pulse ? <circle r={19} fill="none" className="gr-node-pulse stroke-leafGreen" strokeWidth={5} data-testid="node-pulse" /> : null}
      <circle cx={1.5} cy={3} r={19} className="fill-inkCharcoal" opacity={0.25} />
      <circle
        r={19}
        className={`${FILL[kind]} ${ring}`}
        strokeWidth={kind === 'uncertain' ? 5 : 3.5}
        strokeDasharray={kind === 'uncertain' ? '6 3' : undefined}
      />
      {kind === 'uncertain' ? <circle r={16.2} fill="none" className="stroke-inkCharcoal" strokeWidth={1.5} /> : null}
      <text
        y={6}
        textAnchor="middle"
        className="fill-inkCharcoal"
        style={{ font: '800 17px system-ui, sans-serif' }}
      >
        {number}
      </text>
      <g transform="translate(15 -15)">
        <circle r={9} className="fill-warmCream stroke-inkCharcoal" strokeWidth={2} />
        <KindIcon kind={kind} />
      </g>
      {showLabel ? (
        <text
          y={38}
          textAnchor="middle"
          className="fill-inkCharcoal stroke-warmCream"
          strokeWidth={4}
          style={{ font: '700 13px system-ui, sans-serif', paintOrder: 'stroke' }}
        >
          {text}
        </text>
      ) : null}
    </g>
  );
}
