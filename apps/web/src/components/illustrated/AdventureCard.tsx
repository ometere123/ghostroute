import type { ReactNode } from 'react';
import { CompassRose } from './CompassRose';
import { LandmarkShape } from './IllustratedLandmark';

export interface AdventureCardProps {
  title: string;
  /** Heading level for the title. Defaults to 3. */
  headingLevel?: 2 | 3 | 4;
  subtitle?: ReactNode;
  /** Small badges such as "Route Updated". */
  badges?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Replaces the default header strip (for example a card with its own illustration). Decorative. */
  illustration?: ReactNode;
  className?: string;
}

/** Route card with a decorative illustrated header strip. Plain elements, no ui deps. */
export function AdventureCard({
  title,
  headingLevel = 3,
  subtitle,
  badges,
  children,
  footer,
  illustration,
  className = '',
}: AdventureCardProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  return (
    <article
      className={`overflow-hidden rounded-2xl border-[3px] border-inkCharcoal bg-warmCream shadow-[4px_4px_0_0] shadow-inkCharcoal ${className}`}
    >
      {illustration ?? (
      <svg
        viewBox="0 0 320 56"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        focusable="false"
        className="block h-14 w-full border-b-[3px] border-inkCharcoal bg-oceanBlue"
      >
        <path d="M-10 46 Q60 24 130 44 T260 40 T340 36 V60 H-10 Z" className="fill-leafGreen stroke-inkCharcoal" strokeWidth={3} />
        <path d="M-10 52 Q70 38 140 50 T330 46" fill="none" className="stroke-sunshine" strokeWidth={5} strokeDasharray="10 8" strokeLinecap="round" />
        <g transform="translate(22 6) scale(0.8)"><LandmarkShape kind="tree" /></g>
        <g transform="translate(118 8) scale(0.78)"><LandmarkShape kind="kiosk" /></g>
        <g transform="translate(196 6) scale(0.8)"><LandmarkShape kind="church" /></g>
        <g transform="translate(252 8) scale(0.78)"><LandmarkShape kind="pumpkin" /></g>
      </svg>
      )}
      <div className="relative p-4">
        <CompassRose size={44} className="absolute right-3 top-3 opacity-90" />
        <Heading className="pr-14 text-xl font-extrabold text-inkCharcoal">{title}</Heading>
        {subtitle ? <p className="mt-1 text-base text-inkCharcoal">{subtitle}</p> : null}
        {badges ? <div className="mt-2 flex flex-wrap gap-2">{badges}</div> : null}
        {children ? <div className="mt-3 text-inkCharcoal">{children}</div> : null}
        {footer ? <div className="mt-4 flex flex-wrap gap-3">{footer}</div> : null}
      </div>
    </article>
  );
}
