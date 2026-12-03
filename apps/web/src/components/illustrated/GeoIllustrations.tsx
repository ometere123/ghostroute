// Small sticker-style illustrations for the GPS and map UI (task 59.2). Decorative: each is aria-hidden, and the
// meaning is always carried by adjacent text. Palette classes only, no raw hex. No animation, so nothing to
// switch off for reduced motion.
interface IllustrationProps {
  size?: number;
  className?: string;
}

/** A friendly satellite beaming signal arcs down: "GPS assist". */
export function SatelliteIllustration({ size = 56, className = '' }: IllustrationProps) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      <g transform="rotate(-35 32 28)">
        <rect x={4} y={22} width={16} height={12} rx={2} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2.5} />
        <rect x={44} y={22} width={16} height={12} rx={2} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2.5} />
        <path d="M12 22 V34 M52 22 V34" className="stroke-inkCharcoal" strokeWidth={1.5} />
        <path d="M20 28 H24 M40 28 H44" className="stroke-inkCharcoal" strokeWidth={3} strokeLinecap="round" />
        <rect x={24} y={17} width={16} height={22} rx={5} className="fill-sunshine stroke-inkCharcoal" strokeWidth={2.5} />
        <circle cx={32} cy={28} r={3.5} className="fill-warmCream stroke-inkCharcoal" strokeWidth={2} />
      </g>
      <path d="M36 44 Q42 46 44 52 M33 49 Q37 51 38 56" fill="none" className="stroke-leafGreen" strokeWidth={3} strokeLinecap="round" />
      <circle cx={52} cy={54} r={3.5} className="fill-coral stroke-inkCharcoal" strokeWidth={2} />
    </svg>
  );
}

/** A tangerine map pin on a folded paper map: "pick a point". */
export function MapPinIllustration({ size = 56, className = '' }: IllustrationProps) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      <path d="M6 18 L22 12 L42 18 L58 12 V46 L42 52 L22 46 L6 52 Z" className="fill-leafGreen-tint stroke-inkCharcoal" strokeWidth={2.5} strokeLinejoin="round" />
      <path d="M22 12 V46 M42 18 V52" className="stroke-inkCharcoal" strokeWidth={1.5} strokeDasharray="3 3" />
      <ellipse cx={34} cy={48} rx={8} ry={3} className="fill-inkCharcoal" opacity={0.25} />
      <path d="M34 46 C26 36 24 31 24 26 A10 10 0 0 1 44 26 C44 31 42 36 34 46 Z" className="fill-tangerine stroke-inkCharcoal" strokeWidth={2.5} strokeLinejoin="round" />
      <circle cx={34} cy={26} r={4} className="fill-warmCream stroke-inkCharcoal" strokeWidth={2} />
    </svg>
  );
}

/** A robot-free sparkle badge for the AI assist: "suggests, never decides". */
export function SparkleIllustration({ size = 40, className = '' }: IllustrationProps) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      <path d="M20 6 L25 18 L37 23 L25 28 L20 40 L15 28 L3 23 L15 18 Z" className="fill-sunshine stroke-inkCharcoal" strokeWidth={2.5} strokeLinejoin="round" />
      <path d="M38 4 L40 9 L45 11 L40 13 L38 18 L36 13 L31 11 L36 9 Z" className="fill-ghostPurple stroke-inkCharcoal" strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
}

/** A notebook with a pencil: "drafts saved on this device". */
export function DraftsIllustration({ size = 48, className = '' }: IllustrationProps) {
  return (
    <svg viewBox="0 0 56 56" width={size} height={size} aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      <rect x={8} y={8} width={34} height={42} rx={4} className="fill-paper stroke-inkCharcoal" strokeWidth={2.5} />
      <rect x={8} y={8} width={8} height={42} rx={3} className="fill-oceanBlue stroke-inkCharcoal" strokeWidth={2.5} />
      <path d="M22 20 H36 M22 28 H36 M22 36 H31" className="stroke-inkCharcoal" strokeWidth={2.5} strokeLinecap="round" />
      <path d="M38 40 L50 20 L55 23 L43 43 L37 45 Z" className="fill-tangerine stroke-inkCharcoal" strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
}
