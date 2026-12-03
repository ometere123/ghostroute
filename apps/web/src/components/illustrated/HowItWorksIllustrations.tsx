// Four original header illustrations for the "How it works" cards (task 59.1, Requirement 28.3).
// Decorative (aria-hidden): the card heading and text say everything. Palette tokens only, no raw hex.
// Each is a 320 x 56 strip like the AdventureCard header, so they drop in as `illustration`.
import type { ReactNode } from 'react';

export type HowItWorksKind = 'write' | 'clarify' | 'offline' | 'repair';

function Strip({ kind, children }: { kind: HowItWorksKind; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 320 56"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      data-illustration={kind}
      className="block h-14 w-full border-b-[3px] border-inkCharcoal"
    >
      {children}
    </svg>
  );
}

const line = 'stroke-inkCharcoal';

/** 1. Write it down: a notepad with pencil lines and a pencil. */
function Write() {
  return (
    <Strip kind="write">
      <rect width={320} height={56} className="fill-sunshine" />
      <rect x={92} y={8} width={96} height={52} rx={4} className={`fill-warmCream ${line}`} strokeWidth={3} />
      <path d="M104 22h72M104 32h56M104 42h64" className={line} strokeWidth={3} strokeLinecap="round" />
      <path d="M200 44l30-30 8 8-30 30-11 3z" className={`fill-tangerine ${line}`} strokeWidth={3} strokeLinejoin="round" />
      <path d="M229 15l8 8" className={line} strokeWidth={3} />
      <circle cx={46} cy={30} r={11} className={`fill-leafGreen ${line}`} strokeWidth={3} />
      <path d="M46 41v10" className={line} strokeWidth={3} strokeLinecap="round" />
      <path d="M270 16l8 20h-16z" className={`fill-oceanBlue ${line}`} strokeWidth={3} strokeLinejoin="round" />
    </Strip>
  );
}

/** 2. Clear up the doubts: a question bubble with answer choices beside a small ghost. */
function Clarify() {
  return (
    <Strip kind="clarify">
      <rect width={320} height={56} className="fill-ghostPurple-tint" />
      <path d="M40 8h96a8 8 0 018 8v18a8 8 0 01-8 8H70l-14 10v-10H40a8 8 0 01-8-8V16a8 8 0 018-8z" className={`fill-warmCream ${line}`} strokeWidth={3} strokeLinejoin="round" />
      <path d="M82 20a8 8 0 1115 3c-3 2-5 3-5 7M92 36v.01" className={line} strokeWidth={3.5} strokeLinecap="round" fill="none" />
      <rect x={168} y={10} width={64} height={14} rx={7} className={`fill-leafGreen ${line}`} strokeWidth={3} />
      <rect x={168} y={32} width={64} height={14} rx={7} className={`fill-warmCream ${line}`} strokeWidth={3} />
      <path d="M262 50V28a16 16 0 0132 0v22l-5-4-5 4-6-4-5 4-5-4z" className={`fill-ghostPurple ${line}`} strokeWidth={3} strokeLinejoin="round" />
      <circle cx={272} cy={28} r={2.5} className="fill-inkCharcoal" />
      <circle cx={284} cy={28} r={2.5} className="fill-inkCharcoal" />
    </Strip>
  );
}

/** 3. Follow it offline: a phone with a crossed signal beside a trail of checkpoints. */
function Offline() {
  return (
    <Strip kind="offline">
      <rect width={320} height={56} className="fill-oceanBlue" />
      <path d="M10 46q70-22 150-6t150-14" fill="none" className="stroke-warmCream" strokeWidth={5} strokeDasharray="9 8" strokeLinecap="round" />
      <circle cx={52} cy={40} r={8} className={`fill-leafGreen ${line}`} strokeWidth={3} />
      <circle cx={118} cy={36} r={8} className={`fill-leafGreen ${line}`} strokeWidth={3} />
      <circle cx={196} cy={42} r={8} className={`fill-warmCream ${line}`} strokeWidth={3} />
      <rect x={236} y={5} width={34} height={46} rx={7} className={`fill-warmCream ${line}`} strokeWidth={3} />
      <path d="M244 24a12 12 0 0118 0M248 30a7 7 0 0110 0" fill="none" className={line} strokeWidth={3} strokeLinecap="round" />
      <path d="M242 14l22 24" className="stroke-coral" strokeWidth={4} strokeLinecap="round" />
    </Strip>
  );
}

/** 4. Repair it together: two figures patching a signpost, with an "updated" star. */
function Repair() {
  return (
    <Strip kind="repair">
      <rect width={320} height={56} className="fill-leafGreen" />
      <path d="M-10 50q60-14 120 0t140 0 100-6V60H-10z" className="fill-warmCream" opacity={0.55} />
      <path d="M160 52V14" className={line} strokeWidth={5} strokeLinecap="round" />
      <path d="M160 14h50l8 8-8 8h-50z" className={`fill-tangerine ${line}`} strokeWidth={3} strokeLinejoin="round" />
      <path d="M160 32h-44l-8 8 8 8h44z" className={`fill-warmCream ${line}`} strokeWidth={3} strokeLinejoin="round" />
      <circle cx={60} cy={22} r={8} className={`fill-sunshine ${line}`} strokeWidth={3} />
      <path d="M60 30v14M60 36l16-6M60 44l-8 8M60 44l8 8" className={line} strokeWidth={3.5} strokeLinecap="round" fill="none" />
      <circle cx={264} cy={22} r={8} className={`fill-ghostPurple ${line}`} strokeWidth={3} />
      <path d="M264 30v14M264 36l-16-6M264 44l-8 8M264 44l8 8" className={line} strokeWidth={3.5} strokeLinecap="round" fill="none" />
      <path d="M226 8l3 7 7 .8-5.2 4.8 1.5 7-6.3-3.6-6.3 3.6 1.5-7-5.2-4.8 7-.8z" className={`fill-sunshine ${line}`} strokeWidth={2} strokeLinejoin="round" />
    </Strip>
  );
}

const BY_KIND: Record<HowItWorksKind, () => ReactNode> = { write: Write, clarify: Clarify, offline: Offline, repair: Repair };

export function HowItWorksIllustration({ kind }: { kind: HowItWorksKind }) {
  return <>{BY_KIND[kind]()}</>;
}
