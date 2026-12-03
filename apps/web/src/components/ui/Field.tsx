import type { ReactNode } from 'react';
import { cx } from './cx';

/** Shared styling for Input and Textarea. */
export const fieldControlClass = (invalid: boolean): string =>
  cx(
    'block w-full min-h-touch rounded-md border-2 bg-paper px-3 py-2 text-base text-inkCharcoal',
    'placeholder:text-inkCharcoal-muted focus-visible:outline-none focus-visible:shadow-focus',
    'disabled:cursor-not-allowed disabled:bg-inkCharcoal/10 disabled:text-inkCharcoal-muted',
    invalid ? 'border-coral-ink' : 'border-inkCharcoal',
  );

export interface FieldChromeProps {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  /** Extra content rendered under the control (e.g. the character counter). */
  footer?: ReactNode;
  descriptionId: string;
  errorId: string;
  className?: string;
  children: ReactNode;
}

/** Label, control, description and error slots. The control wires aria-describedby itself. */
export function FieldChrome({
  id,
  label,
  description,
  error,
  footer,
  descriptionId,
  errorId,
  className,
  children,
}: FieldChromeProps) {
  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="font-display text-base font-semibold">
        {label}
      </label>
      {description ? (
        <p id={descriptionId} className="text-sm text-inkCharcoal-muted">
          {description}
        </p>
      ) : null}
      {children}
      <div className="flex items-start justify-between gap-3">
        {error ? (
          <p id={errorId} role="alert" className="text-sm font-semibold text-coral-ink">
            <span aria-hidden="true">⚠ </span>
            {error}
          </p>
        ) : (
          <span />
        )}
        {footer}
      </div>
    </div>
  );
}
