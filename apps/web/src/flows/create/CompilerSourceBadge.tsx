// <CompilerSourceBadge source fallbackReason? />
// Shows which compiler produced the current draft: "Compiled on this device" or
// "Compiled by GhostRoute server". When the device compiler was used because the server could not be
// used, a short plain-language reason follows. Reuse it on any screen that shows a draft.
import { Badge } from '../../components/ui';
import {
  COMPILER_SOURCE_LABELS,
  FALLBACK_REASON_TEXT,
  type CompilerSource,
  type FallbackReason,
} from '../../api/compileStrategy';

export interface CompilerSourceBadgeProps {
  source: CompilerSource;
  fallbackReason?: FallbackReason | null;
  className?: string;
}

export function CompilerSourceBadge({ source, fallbackReason, className = '' }: CompilerSourceBadgeProps) {
  return (
    <div className={`flex flex-col items-start gap-1 ${className}`} data-testid="compiler-source">
      <Badge status="info" data-source={source}>
        {COMPILER_SOURCE_LABELS[source]}
      </Badge>
      {source === 'local' && fallbackReason ? (
        <p className="text-sm text-inkCharcoal">{FALLBACK_REASON_TEXT[fallbackReason]}</p>
      ) : null}
    </div>
  );
}
