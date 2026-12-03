import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export type GhostVariant = 'uncertain' | 'reported' | 'stale';

export const GHOST_LABELS: Record<GhostVariant, string> = {
  uncertain: 'Uncertain landmark',
  reported: 'Reported missing',
  stale: 'May have changed',
};

/** Ghost drawn in a 64x64 box. Embeddable inside any <svg>. Decorative on its own. */
export function GhostShape({ variant, animate }: { variant: GhostVariant; animate: boolean }) {
  return (
    <g>
      {animate ? (
        <animateTransform
          attributeName="transform"
          type="translate"
          values="0 0; 0 -3; 0 0"
          dur="3.2s"
          repeatCount="indefinite"
        />
      ) : null}
      <path
        d="M12 56 V30 C12 15 21 7 32 7 C43 7 52 15 52 30 V56 L45.5 50 L39 56 L32 50 L25 56 L18.5 50 Z"
        className={animate ? 'fill-ghostPurple stroke-inkCharcoal gr-ghost-shimmer' : 'fill-ghostPurple stroke-inkCharcoal'}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <ellipse cx={25} cy={30} rx={3.4} ry={4.4} className="fill-warmCream stroke-inkCharcoal" strokeWidth={1.5} />
      <ellipse cx={39} cy={30} rx={3.4} ry={4.4} className="fill-warmCream stroke-inkCharcoal" strokeWidth={1.5} />
      <circle cx={26} cy={31} r={1.7} className="fill-inkCharcoal" />
      <circle cx={40} cy={31} r={1.7} className="fill-inkCharcoal" />
      <circle cx={19.5} cy={38} r={2.6} className="fill-coral" />
      <circle cx={44.5} cy={38} r={2.6} className="fill-coral" />
      <path d="M28 39 Q32 43 36 39" fill="none" className="stroke-inkCharcoal" strokeWidth={2} strokeLinecap="round" />
      {/* Variant badge: shape differs per variant so colour is never the only cue. */}
      <g transform="translate(46 2)">
        {variant === 'uncertain' ? (
          <>
            <circle cx={8} cy={8} r={8} className="fill-sunshine stroke-inkCharcoal" strokeWidth={2} />
            <path d="M5.2 6.2 Q5.4 3.2 8 3.2 Q10.8 3.4 10.6 6 Q10.4 7.4 8.6 8.4 V9.6" fill="none" className="stroke-inkCharcoal" strokeWidth={1.8} strokeLinecap="round" />
            <circle cx={8.6} cy={12.4} r={1.1} className="fill-inkCharcoal" />
          </>
        ) : null}
        {variant === 'reported' ? (
          <>
            <circle cx={8} cy={8} r={8} className="fill-coral stroke-inkCharcoal" strokeWidth={2} />
            <path d="M8 3.6 V9" className="stroke-inkCharcoal" strokeWidth={2.2} strokeLinecap="round" />
            <circle cx={8} cy={12.2} r={1.2} className="fill-inkCharcoal" />
          </>
        ) : null}
        {variant === 'stale' ? (
          <>
            <circle cx={8} cy={8} r={8} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2} />
            <path d="M8 3.6 V8.2 L11 10" fill="none" className="stroke-inkCharcoal" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : null}
      </g>
    </g>
  );
}

export interface GhostCheckpointProps {
  variant?: GhostVariant;
  /** Overrides the default label text. Never put invented directions here. */
  label?: string;
  /** Hide the visible text label (the accessible name is kept). */
  showLabel?: boolean;
  /** Pixel size of the ghost glyph. */
  size?: number;
  className?: string;
}

/**
 * Friendly ghost for uncertain, reported or stale landmarks (Requirement 17.6).
 * Ghost purple plus a distinct glyph plus a text label. It never shows directions.
 */
export function GhostCheckpoint({
  variant = 'uncertain',
  label,
  showLabel = true,
  size = 56,
  className = '',
}: GhostCheckpointProps) {
  const reduced = usePrefersReducedMotion();
  const text = label ?? GHOST_LABELS[variant];
  return (
    <span
      role="img"
      aria-label={`Ghost checkpoint: ${text}`}
      data-variant={variant}
      className={`inline-flex items-center gap-2 ${className}`}
    >
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
        className="shrink-0 overflow-visible"
      >
        <GhostShape variant={variant} animate={!reduced} />
      </svg>
      {showLabel ? (
        <span aria-hidden="true" className="rounded-full border-2 border-inkCharcoal bg-warmCream px-3 py-1 text-base font-semibold text-inkCharcoal">
          {text}
        </span>
      ) : null}
    </span>
  );
}
