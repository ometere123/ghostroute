// <CompileButton text onCompiled />
// Runs the compile strategy (the server first, which picks AI or rules; this device when offline or the server
// cannot be reached; see api/compileStrategy.ts). `preferLocal` turns the server's AI off.
//   - Disabled while `canCompile(text)` is false. While the text is under 10 characters it shows the
//     message "Please enter directions before compiling." (Requirement 1.3).
//   - Shows a loading state while compiling and an error message (role="alert") if compiling fails.
//   - Calls `onCompiled(result)` once with the draft, the compiler source and any fallback reason.
//     It does not touch the draft store or the router; the parent decides what happens next.
import { MAX_DIRECTION_TEXT_LENGTH, MIN_DIRECTION_TEXT_LENGTH, canCompile } from '@ghostroute/core';
import { useEffect, useRef, useState } from 'react';
import { compileWithFallback, type CompileResult } from '../../api/compileStrategy';
import { isApiError } from '../../api/client';
import { Button } from '../../components/ui';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

export const COMPILE_DISABLED_MESSAGE = 'Please enter directions before compiling.';
export const COMPILE_TOO_LONG_MESSAGE = `Directions can be at most ${MAX_DIRECTION_TEXT_LENGTH.toLocaleString('en-US')} characters.`;

export interface CompileButtonProps {
  text: string;
  onCompiled: (result: CompileResult) => void;
  /** The "Use AI assistance" switch is off: ask the server not to use its AI compiler. */
  preferLocal?: boolean;
  className?: string;
}

function errorMessage(e: unknown): string {
  if (isApiError(e) && e.fields.length > 0) return e.fields.map((f) => f.message).join(' ');
  if (isApiError(e)) return e.message;
  return 'Something went wrong while compiling. Please try again.';
}

export function CompileButton({ text, onCompiled, preferLocal = false, className = '' }: CompileButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useOnlineStatus();
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const enabled = canCompile(text);
  const hint = text.length < MIN_DIRECTION_TEXT_LENGTH ? COMPILE_DISABLED_MESSAGE : enabled ? null : COMPILE_TOO_LONG_MESSAGE;

  async function run() {
    if (!enabled || loading) return;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setLoading(true);
    setError(null);
    try {
      const result = await compileWithFallback(text, { signal: mine.signal, ...(preferLocal ? { preferLocal: true } : {}) });
      if (mine.signal.aborted) return;
      onCompiled(result);
    } catch (e) {
      if (mine.signal.aborted) return;
      setError(errorMessage(e));
    } finally {
      if (!mine.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <Button
        size="lg"
        disabled={!enabled}
        loading={loading}
        onClick={run}
        aria-describedby={hint ? 'compile-hint' : undefined}
      >
        {loading ? 'Compiling…' : 'Compile'}
      </Button>
      {hint ? (
        <p id="compile-hint" role="status" className="text-base font-semibold text-inkCharcoal">
          {hint}
        </p>
      ) : null}
      {!online && enabled ? (
        <p className="text-sm text-inkCharcoal">You are offline. Your directions will be compiled on this device.</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-base font-semibold text-coral-ink">
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}
