import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, sets aria-busy and blocks activation. */
  loading?: boolean;
  fullWidth?: boolean;
}

// Ink text on every fill: tangerine, coral and white all pass AA with Ink charcoal.
const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-tangerine text-inkCharcoal border-2 border-inkCharcoal shadow-sticker hover:-translate-y-0.5 active:translate-x-1 active:translate-y-1 active:shadow-none',
  secondary:
    'bg-paper text-inkCharcoal border-2 border-inkCharcoal shadow-sticker-sm hover:bg-sunshine-tint active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
  ghost: 'bg-transparent text-inkCharcoal border-2 border-transparent underline underline-offset-4 hover:bg-inkCharcoal/10',
  danger:
    'bg-coral text-inkCharcoal border-2 border-inkCharcoal shadow-sticker-sm hover:-translate-y-0.5 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
};

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-touch min-w-touch px-4 py-2 text-base',
  lg: 'min-h-[3.5rem] min-w-touch px-6 py-3 text-lg',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, fullWidth = false, disabled, className, children, type = 'button', ...rest },
  ref,
) {
  const inactive = disabled || loading;
  return (
    <button
      ref={ref}
      type={type}
      disabled={inactive}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-md font-display font-semibold leading-tight',
        'transition-transform duration-fast focus-visible:outline-none focus-visible:shadow-focus',
        'disabled:cursor-not-allowed disabled:border-inkCharcoal-muted disabled:bg-inkCharcoal/10 disabled:text-inkCharcoal-muted disabled:shadow-none disabled:transform-none disabled:no-underline',
        variants[variant],
        sizes[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading && <Spinner decorative className="h-4 w-4" />}
      {children}
    </button>
  );
});
