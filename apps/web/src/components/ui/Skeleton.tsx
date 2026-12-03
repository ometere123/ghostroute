import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx';

export type SkeletonProps = HTMLAttributes<HTMLDivElement>;

/** Placeholder block. Decorative: hidden from assistive tech; the parent should announce loading. */
export const Skeleton = forwardRef<HTMLDivElement, SkeletonProps>(function Skeleton(
  { className, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cx('h-4 animate-pulse rounded-md bg-inkCharcoal/10', className)}
      {...rest}
    />
  );
});
