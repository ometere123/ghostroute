export type LandmarkKind =
  | 'church'
  | 'mosque'
  | 'school'
  | 'junction'
  | 'gate'
  | 'kiosk'
  | 'filling-station'
  | 'bus-stop'
  | 'market'
  | 'tree'
  | 'bridge'
  | 'building'
  | 'pin'
  | 'pumpkin';

export const LANDMARK_KIND_LABELS: Record<LandmarkKind, string> = {
  church: 'Church',
  mosque: 'Mosque',
  school: 'School',
  junction: 'Junction',
  gate: 'Gate',
  kiosk: 'Kiosk or shop',
  'filling-station': 'Filling station',
  'bus-stop': 'Bus stop',
  market: 'Market',
  tree: 'Tree',
  bridge: 'Bridge',
  building: 'Building',
  pin: 'Landmark',
  pumpkin: 'Pumpkin',
};

// Order matters: the first matching rule wins ("school gate" is a school).
const RULES: ReadonlyArray<readonly [LandmarkKind, RegExp]> = [
  ['church', /\b(church|cathedral|parish|chapel)\b/i],
  ['mosque', /\b(mosque|masjid)\b/i],
  ['school', /\b(school|college|academy|nursery)\b/i],
  ['filling-station', /\b(filling station|petrol|gas station|fuel)\b/i],
  ['bus-stop', /\b(bus stop|bus park|motor park|bus station)\b/i],
  ['market', /\b(market)\b/i],
  ['kiosk', /\b(kiosk|shop|store|stall|pharmacy|salon|provisions)\b/i],
  ['bridge', /\b(bridge|culvert|flyover)\b/i],
  ['junction', /\b(junction|roundabout|crossroads?|intersection|fork)\b/i],
  ['tree', /\b(trees?|mango|palm|baobab|iroko|bush)\b/i],
  ['gate', /\b(gate|gateway|archway)\b/i],
  ['building', /\b(building|house|compound|hospital|clinic|bank|hotel|office|storey|story|bungalow|block)\b/i],
];

/** Picks an icon kind from landmark text. Pure and deterministic. */
export function landmarkKindFromText(text: string): LandmarkKind {
  for (const [kind, re] of RULES) {
    if (re.test(text)) return kind;
  }
  return 'pin';
}

const S = 2.5; // outline width in the 48x48 icon box

/** Icon drawn in a 48x48 box. Embeddable inside any <svg>. */
export function LandmarkShape({ kind }: { kind: LandmarkKind }) {
  const ink = 'stroke-inkCharcoal';
  switch (kind) {
    case 'church':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={12} y={24} width={24} height={20} className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <path d="M8 25 L24 12 L40 25 Z" className={`fill-coral ${ink}`} strokeWidth={S} />
          <path d="M24 3 V11 M20.5 6 H27.5" className={ink} strokeWidth={S} fill="none" />
          <path d="M20 44 V35 Q24 30 28 35 V44 Z" className={`fill-oceanBlue ${ink}`} strokeWidth={2} />
        </g>
      );
    case 'mosque':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={8} y={29} width={26} height={15} className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <path d="M10 29 A11 11 0 0 1 32 29 Z" className={`fill-leafGreen ${ink}`} strokeWidth={S} />
          <path d="M21 18 V12" className={ink} strokeWidth={S} fill="none" />
          <circle cx={21} cy={10} r={2} className={`fill-tangerine ${ink}`} strokeWidth={2} />
          <rect x={36} y={14} width={7} height={30} className={`fill-oceanBlue ${ink}`} strokeWidth={S} />
          <path d="M35.5 14 L39.5 6 L43.5 14 Z" className={`fill-coral ${ink}`} strokeWidth={2} />
          <path d="M17 44 V37 Q21 33 25 37 V44" className={`fill-warmCream ${ink}`} strokeWidth={2} />
        </g>
      );
    case 'school':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={5} y={20} width={38} height={24} className={`fill-coral ${ink}`} strokeWidth={S} />
          <path d="M3 21 L24 8 L45 21 Z" className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <rect x={9} y={26} width={7} height={7} className={`fill-warmCream ${ink}`} strokeWidth={2} />
          <rect x={32} y={26} width={7} height={7} className={`fill-warmCream ${ink}`} strokeWidth={2} />
          <rect x={20} y={32} width={8} height={12} className={`fill-oceanBlue ${ink}`} strokeWidth={2} />
          <path d="M24 8 V2 L31 4 L24 6" className={`fill-sunshine ${ink}`} strokeWidth={1.8} />
        </g>
      );
    case 'junction':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <path d="M20 44 V28 L6 14 H14 L24 24 L34 14 H42 L28 28 V44 Z" className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <path d="M24 28 V40" className={ink} strokeWidth={2} strokeDasharray="3 3" fill="none" />
          <circle cx={24} cy={8} r={5} className={`fill-coral ${ink}`} strokeWidth={S} />
        </g>
      );
    case 'gate':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={5} y={12} width={8} height={32} className={`fill-oceanBlue ${ink}`} strokeWidth={S} />
          <rect x={35} y={12} width={8} height={32} className={`fill-oceanBlue ${ink}`} strokeWidth={S} />
          <path d="M13 18 H35 M13 26 H35 M13 34 H35" className={ink} strokeWidth={S} fill="none" />
          <circle cx={9} cy={9} r={3.4} className={`fill-sunshine ${ink}`} strokeWidth={2} />
          <circle cx={39} cy={9} r={3.4} className={`fill-sunshine ${ink}`} strokeWidth={2} />
        </g>
      );
    case 'kiosk':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={9} y={20} width={30} height={24} className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <path d="M5 21 L9 8 H39 L43 21 Z" className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <path d="M16 8 L14 21 M24 8 V21 M32 8 L34 21" className={ink} strokeWidth={2} fill="none" />
          <rect x={14} y={26} width={20} height={6} className={`fill-warmCream ${ink}`} strokeWidth={2} />
          <rect x={9} y={34} width={30} height={4} className={`fill-leafGreen ${ink}`} strokeWidth={2} />
        </g>
      );
    case 'filling-station':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={4} y={6} width={40} height={6} className={`fill-coral ${ink}`} strokeWidth={S} />
          <rect x={12} y={16} width={16} height={28} className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <rect x={15} y={20} width={10} height={8} className={`fill-warmCream ${ink}`} strokeWidth={2} />
          <path d="M28 22 H33 Q36 22 36 26 V36 Q36 39 39 39 Q41 39 41 36 V26" className={ink} strokeWidth={2.2} fill="none" />
          <path d="M8 44 H40" className={ink} strokeWidth={S} />
        </g>
      );
    case 'bus-stop':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <path d="M14 44 V10" className={ink} strokeWidth={3} fill="none" />
          <rect x={6} y={4} width={16} height={12} rx={3} className={`fill-oceanBlue ${ink}`} strokeWidth={S} />
          <rect x={9} y={7} width={10} height={4} className={`fill-warmCream ${ink}`} strokeWidth={1.2} />
          <rect x={24} y={30} width={20} height={5} className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <path d="M27 35 V44 M41 35 V44" className={ink} strokeWidth={S} fill="none" />
        </g>
      );
    case 'market':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <path d="M4 20 L8 6 H40 L44 20 Z" className={`fill-coral ${ink}`} strokeWidth={S} />
          <path d="M14 6 L12 20 M24 6 V20 M34 6 L36 20" className={ink} strokeWidth={2} fill="none" />
          <path d="M8 20 V44 M40 20 V44" className={ink} strokeWidth={S} fill="none" />
          <rect x={8} y={32} width={32} height={6} className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <circle cx={16} cy={28} r={3.6} className={`fill-tangerine ${ink}`} strokeWidth={2} />
          <circle cx={25} cy={28} r={3.6} className={`fill-leafGreen ${ink}`} strokeWidth={2} />
          <circle cx={33} cy={28} r={3.6} className={`fill-coral ${ink}`} strokeWidth={2} />
        </g>
      );
    case 'tree':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={21} y={28} width={7} height={16} className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <circle cx={24} cy={19} r={14} className={`fill-leafGreen ${ink}`} strokeWidth={S} />
          <circle cx={18} cy={16} r={3} className="fill-sunshine" />
          <circle cx={29} cy={22} r={2.4} className="fill-sunshine" />
        </g>
      );
    case 'bridge':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <path d="M2 38 Q10 38 12 44 H36 Q38 38 46 38" fill="none" className="stroke-oceanBlue" strokeWidth={4} />
          <path d="M3 24 Q24 6 45 24 V30 H3 Z" className={`fill-sunshine ${ink}`} strokeWidth={S} />
          <path d="M14 30 Q24 16 34 30" fill="none" className={ink} strokeWidth={2} />
          <path d="M3 24 H45" className={ink} strokeWidth={2} />
        </g>
      );
    case 'building':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <rect x={10} y={10} width={28} height={34} className={`fill-oceanBlue ${ink}`} strokeWidth={S} />
          <path d="M8 10 H40" className={ink} strokeWidth={S} />
          <rect x={15} y={15} width={6} height={6} className={`fill-warmCream ${ink}`} strokeWidth={1.8} />
          <rect x={27} y={15} width={6} height={6} className={`fill-warmCream ${ink}`} strokeWidth={1.8} />
          <rect x={15} y={26} width={6} height={6} className={`fill-warmCream ${ink}`} strokeWidth={1.8} />
          <rect x={27} y={26} width={6} height={6} className={`fill-sunshine ${ink}`} strokeWidth={1.8} />
          <rect x={20} y={36} width={8} height={8} className={`fill-tangerine ${ink}`} strokeWidth={1.8} />
        </g>
      );
    case 'pumpkin':
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <ellipse cx={24} cy={28} rx={17} ry={14} className={`fill-tangerine ${ink}`} strokeWidth={S} />
          <path d="M24 14 Q24 30 24 42 M16 16 Q10 28 16 41 M32 16 Q38 28 32 41" fill="none" className={ink} strokeWidth={1.6} />
          <path d="M24 14 Q24 8 28 6" fill="none" className={ink} strokeWidth={3} />
          <path d="M28 8 Q34 4 36 9 Q31 11 28 8 Z" className={`fill-leafGreen ${ink}`} strokeWidth={1.6} />
        </g>
      );
    case 'pin':
    default:
      return (
        <g strokeLinejoin="round" strokeLinecap="round">
          <path d="M24 44 C14 30 10 24 10 18 A14 14 0 0 1 38 18 C38 24 34 30 24 44 Z" className={`fill-coral ${ink}`} strokeWidth={S} />
          <circle cx={24} cy={18} r={5.5} className={`fill-warmCream ${ink}`} strokeWidth={2} />
        </g>
      );
  }
}

export interface IllustratedLandmarkProps {
  /** Landmark text from the author. The icon is chosen by keyword. */
  text?: string;
  /** Force an icon kind instead of detecting it from text. */
  kind?: LandmarkKind;
  size?: number;
  /** Set when the icon is purely decorative next to its own text. */
  decorative?: boolean;
  className?: string;
}

/** Small original icon for a landmark. Has a text alternative unless decorative. */
export function IllustratedLandmark({
  text = '',
  kind,
  size = 48,
  decorative = false,
  className = '',
}: IllustratedLandmarkProps) {
  const resolved = kind ?? landmarkKindFromText(text);
  const label = LANDMARK_KIND_LABELS[resolved];
  const a11y = decorative
    ? ({ 'aria-hidden': true } as const)
    : ({ role: 'img', 'aria-label': text.trim() ? `${label}: ${text.trim()}` : label } as const);
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      focusable="false"
      data-kind={resolved}
      className={className}
      {...a11y}
    >
      <LandmarkShape kind={resolved} />
    </svg>
  );
}
