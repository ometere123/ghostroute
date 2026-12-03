/** Compass body in an 80x80 box, embeddable inside any <svg>. Decorative. */
export function CompassRoseShape() {
  return (
    <g>
      <circle cx={40} cy={40} r={34} className="fill-warmCream stroke-inkCharcoal" strokeWidth={3} />
      <circle cx={40} cy={40} r={28} fill="none" className="stroke-oceanBlue" strokeWidth={2} strokeDasharray="3 4" />
      <path d="M40 8 L47 40 L40 72 L33 40 Z" className="fill-tangerine stroke-inkCharcoal" strokeWidth={2} strokeLinejoin="round" />
      <path d="M8 40 L40 33 L72 40 L40 47 Z" className="fill-sunshine stroke-inkCharcoal" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={40} cy={40} r={5} className="fill-coral stroke-inkCharcoal" strokeWidth={2} />
    </g>
  );
}

/** Decorative compass. Not a bearing: it never indicates a real direction. */
export function CompassRose({ size = 72, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 80 80" width={size} height={size} aria-hidden="true" focusable="false" className={className}>
      <CompassRoseShape />
    </svg>
  );
}
