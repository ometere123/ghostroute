// <CompilerSourceBadge source fallbackReason? />
// Shows which compiler produced the current draft, with an icon as well as text:
//   "AI-assisted"                              the server's AI compiler (every item is checked against your words)
//   "Compiled by GhostRoute server (rules)"    the server's standard rules, plus why AI was not used (if known)
//   "Compiled on this device"                  the in-browser compiler, plus why the server was not used
// The same clarification questions and publish gate apply to all three. Reuse it on any screen that shows a draft.
import { SparkleIllustration } from '../../components/illustrated/GeoIllustrations';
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

const TINT: Record<CompilerSource, string> = { ai: 'bg-sunshine-tint', server: 'bg-oceanBlue-tint', local: 'bg-leafGreen-tint' };

export function CompilerSourceBadge({ source, fallbackReason, className = '' }: CompilerSourceBadgeProps) {
  return (
    <div
      className={`flex items-start gap-3 rounded-lg border-2 border-inkCharcoal p-3 shadow-sticker-sm ${TINT[source]} ${className}`}
      data-testid="compiler-source"
    >
      {source === 'ai' ? <SparkleIllustration size={36} /> : null}
      <div className="flex min-w-0 flex-col items-start gap-1">
        <Badge status="info" data-source={source}>
          {COMPILER_SOURCE_LABELS[source]}
        </Badge>
        {source === 'ai' ? (
          <p className="m-0 text-sm text-inkCharcoal">
            AI only suggested checkpoints from your own words. You still answer every question before publishing.
          </p>
        ) : fallbackReason ? (
          <p className="m-0 text-sm text-inkCharcoal">{FALLBACK_REASON_TEXT[fallbackReason]}</p>
        ) : null}
      </div>
    </div>
  );
}