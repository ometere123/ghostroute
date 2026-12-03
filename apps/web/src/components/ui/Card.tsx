import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx';

export type CardTone = 'paper' | 'cream' | 'sunshine' | 'ocean' | 'ghost';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  tone?: CardTone;
}

// Tinted fills carry Ink charcoal text only.
const tones: Record<CardTone, string> = {
  paper: 'bg-paper',
  cream: 'bg-warmCream',
  sunshine: 'bg-sunshine-tint',
  ocean: 'bg-oceanBlue-tint',
  ghost: 'bg-ghostPurple-tint',
};

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { tone = 'paper', className, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cx('rounded-lg border-2 border-inkCharcoal p-4 text-inkCharcoal shadow-sticker', tones[tone], className)}
      {...rest}
    />
  );
});
