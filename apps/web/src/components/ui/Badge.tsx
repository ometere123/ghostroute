import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';

export type BadgeStatus = 'confirmed' | 'current' | 'uncertain' | 'blocked' | 'stale' | 'info';

export interface BadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  status: BadgeStatus;
  /** Overrides the default label. Status is always shown with an icon and text, never colour alone. */
  children?: ReactNode;
}

const svgProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

const icons: Record<BadgeStatus, ReactNode> = {
  confirmed: <path d="M3 8.5l3.2 3L13 4.5" />,
  current: <circle cx="8" cy="8" r="4" />,
  uncertain: <path d="M3 14V7a5 5 0 0110 0v7l-1.7-1.5L9.7 14 8 12.5 6.3 14l-1.6-1.5L3 14z" />,
  blocked: <path d="M8 2l6 11H2L8 2zM8 6.5v3M8 11.5v.01" />,
  stale: <path d="M13 8a5 5 0 11-1.5-3.5M13 2.5v3h-3" />,
  info: <path d="M8 7v5M8 4.5v.01" />,
};

const labels: Record<BadgeStatus, string> = {
  confirmed: 'Confirmed',
  current: 'Current',
  uncertain: 'Uncertain landmark',
  blocked: 'Blocked',
  stale: 'Route Updated',
  info: 'Info',
};

// Fill + Ink charcoal text; the border and icon stay Ink so status never relies on hue alone.
const styles: Record<BadgeStatus, string> = {
  confirmed: 'bg-leafGreen-tint',
  current: 'bg-oceanBlue-tint',
  uncertain: 'bg-ghostPurple-tint',
  blocked: 'bg-coral-tint',
  stale: 'bg-sunshine',
  info: 'bg-paper',
};

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { status, className, children, ...rest },
  ref,
) {
  return (
    <span
      ref={ref}
      data-status={status}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-pill border-2 border-inkCharcoal px-3 py-0.5 text-sm font-bold text-inkCharcoal',
        styles[status],
        className,
      )}
      {...rest}
    >
      <svg {...svgProps}>{icons[status]}</svg>
      {children ?? labels[status]}
    </span>
  );
});

export const badgeLabels = labels;
