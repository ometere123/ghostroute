// <CompilerSourceBadge source fallbackReason? />
// Shows which compiler produced the current draft, with an icon as well as text:
//   "AI-assisted"                              the server's AI compiler (every item is checked against your words)
//   "Compiled by GhostRoute server (rules)"    the server's standard rules, plus why AI was not used (if known)
//   "Compiled on this device"                  the in-browser compiler, plus why the server was not used
// The same clarification questions and publish gate apply to all three. Reuse it on any screen that shows a draft.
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

const ICON: Record<CompilerSource, string> = { ai: '✨', server: '⚙', local: '📱' };

export function CompilerSourceBadge({ source, fallbackReason, className = '' }: CompilerSourceBadgeProps) {
  return (
    <div className={`flex flex-col items-start gap-1 ${className}`} data-testid="compiler-source">
      <Badge status="info" data-source={source}>
        <span aria-hidden="true">{ICON[source]} </span>
        {COMPILER_SOURCE_LABELS[source]}
      </Badge>
      {source === 'ai' ? (
        <p className="text-sm text-inkCharcoal">
          AI only suggested checkpoints from your own words. You still answer every question before publishing.
        </p>
      ) : fallbackReason ? (
        <p className="text-sm text-inkCharcoal">{FALLBACK_REASON_TEXT[fallbackReason]}</p>
      ) : null}
    </div>
  );
}
