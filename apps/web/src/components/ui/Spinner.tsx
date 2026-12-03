import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx';

export interface SpinnerProps extends HTMLAttributes<HTMLSpanElement> {
  /** Accessible label. Pass `decorative` when a nearby element already announces loading. */
  label?: string;
  decorative?: boolean;
}

/** Compass-ring spinner. Animation is disabled under prefers-reduced-motion by the global rule. */
export const Spinner = forwardRef<HTMLSpanElement, SpinnerProps>(function Spinner(
  { label = 'Loading', decorative = false, className, ...rest },
  ref,
) {
  return (
    <span
      ref={ref}
      role={decorative ? undefined : 'status'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      className={cx(
        'inline-block h-5 w-5 animate-spin rounded-pill border-[3px] border-inkCharcoal border-t-transparent',
        className,
      )}
      {...rest}
    />
  );
});
