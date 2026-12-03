import {
  forwardRef,
  useId,
  useState,
  type ChangeEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';
import { FieldChrome, fieldControlClass } from './Field';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  /** Show "n / maxLength". Needs `maxLength`. */
  showCounter?: boolean;
  wrapperClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {
    label,
    description,
    error,
    showCounter = false,
    id,
    className,
    wrapperClassName,
    maxLength,
    value,
    defaultValue,
    onChange,
    'aria-describedby': extraDescribedBy,
    ...rest
  },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? `textarea-${autoId}`;
  const descriptionId = `${fieldId}-description`;
  const errorId = `${fieldId}-error`;
  const counterId = `${fieldId}-counter`;

  const [uncontrolledLength, setUncontrolledLength] = useState(String(defaultValue ?? '').length);
  const length = value !== undefined ? String(value).length : uncontrolledLength;
  const counting = showCounter && maxLength !== undefined;
  const nearLimit = counting && length >= maxLength * 0.9;

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setUncontrolledLength(event.target.value.length);
    onChange?.(event);
  };

  const describedBy =
    [description ? descriptionId : null, error ? errorId : null, counting ? counterId : null, extraDescribedBy]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <FieldChrome
      id={fieldId}
      label={label}
      description={description}
      error={error}
      descriptionId={descriptionId}
      errorId={errorId}
      className={wrapperClassName}
      footer={
        counting ? (
          <span
            id={counterId}
            aria-live="polite"
            className={cx('shrink-0 text-sm tabular-nums', nearLimit ? 'font-bold text-coral-ink' : 'text-inkCharcoal-muted')}
          >
            {length} / {maxLength}
          </span>
        ) : undefined
      }
    >
      <textarea
        ref={ref}
        id={fieldId}
        maxLength={maxLength}
        value={value}
        defaultValue={defaultValue}
        onChange={handleChange}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cx(fieldControlClass(Boolean(error)), 'min-h-[7rem] resize-y', className)}
        {...rest}
      />
    </FieldChrome>
  );
});
