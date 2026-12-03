// Journey complete (Requirement 10.3). JourneyScreen renders this only when the state machine is COMPLETE,
// which is reachable only by confirming the final checkpoint. Confetti and the ghost's bob are drawn only
// when the user has not asked for reduced motion.
import { Link } from 'react-router-dom';
import { GhostShape } from '../../components/illustrated/GhostCheckpoint';
import { usePrefersReducedMotion } from '../../components/illustrated/usePrefersReducedMotion';
import { Button } from '../../components/ui';

export interface JourneyCompleteScreenProps {
  routeName: string;
  routeVersion: number;
  totalCheckpoints: number;
  /** Times the traveler said they could not find a landmark. */
  recoveryCount?: number;
  onRestart?: () => void;
}

const CONFETTI: ReadonlyArray<{ x: number; y: number; r: number; fill: string; shape: 'rect' | 'circle' }> = [
  { x: 20, y: 14, r: 12, fill: 'fill-tangerine', shape: 'rect' },
  { x: 54, y: 30, r: 0, fill: 'fill-oceanBlue', shape: 'circle' },
  { x: 92, y: 10, r: -18, fill: 'fill-sunshine', shape: 'rect' },
  { x: 130, y: 34, r: 0, fill: 'fill-leafGreen', shape: 'circle' },
  { x: 168, y: 12, r: 25, fill: 'fill-coral', shape: 'rect' },
  { x: 204, y: 32, r: 0, fill: 'fill-ghostPurple', shape: 'circle' },
  { x: 236, y: 12, r: -10, fill: 'fill-tangerine', shape: 'rect' },
  { x: 268, y: 36, r: 0, fill: 'fill-sunshine', shape: 'circle' },
];

function Celebration({ animate }: { animate: boolean }) {
  return (
    <svg viewBox="0 0 288 150" role="img" aria-label="A friendly ghost celebrating with confetti" className="mx-auto h-auto w-full max-w-xs">
      {CONFETTI.map((c, i) => (
        <g key={i} transform={`translate(${c.x} ${c.y})`}>
          <g transform={`rotate(${c.r})`}>
            {c.shape === 'rect' ? (
              <rect x={-5} y={-3} width={10} height={6} rx={1.5} className={`${c.fill} stroke-inkCharcoal`} strokeWidth={1.5} />
            ) : (
              <circle r={4.5} className={`${c.fill} stroke-inkCharcoal`} strokeWidth={1.5} />
            )}
          </g>
          {animate ? (
            <animateTransform
              attributeName="transform"
              type="translate"
              additive="sum"
              values={`0 0; 0 ${8 + (i % 3) * 4}; 0 0`}
              dur={`${2 + (i % 4) * 0.4}s`}
              repeatCount="indefinite"
            />
          ) : null}
        </g>
      ))}
      <g transform="translate(88 40) scale(1.7)">
        <GhostShape variant="stale" animate={animate} />
      </g>
    </svg>
  );
}

export function JourneyCompleteScreen({
  routeName,
  routeVersion,
  totalCheckpoints,
  recoveryCount = 0,
  onRestart,
}: JourneyCompleteScreenProps) {
  const reduced = usePrefersReducedMotion();
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-6 text-center text-inkCharcoal" data-testid="journey-complete">
      <Celebration animate={!reduced} />
      <h1 className="mt-2 text-3xl font-extrabold">You made it!</h1>
      <p className="mt-2 text-lg">
        You confirmed all {totalCheckpoints} checkpoints of <strong>{routeName}</strong>.
      </p>
      <dl className="mx-auto mt-4 max-w-xs rounded-lg border-2 border-inkCharcoal bg-paper p-4 text-left text-lg">
        <div className="flex justify-between gap-4">
          <dt className="font-semibold">Checkpoints</dt>
          <dd>
            {totalCheckpoints} of {totalCheckpoints} confirmed
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="font-semibold">Route version</dt>
          <dd>{routeVersion}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="font-semibold">Times you were unsure</dt>
          <dd>{recoveryCount}</dd>
        </div>
      </dl>
      <div className="mt-6 flex flex-col items-stretch gap-3 sm:flex-row sm:justify-center">
        <Link
          to="/saved"
          className="inline-flex min-h-touch items-center justify-center rounded-md border-2 border-inkCharcoal bg-tangerine px-6 py-3 font-display text-lg font-semibold text-inkCharcoal shadow-sticker focus-visible:outline-none focus-visible:shadow-focus"
        >
          Back to saved routes
        </Link>
        {onRestart ? (
          <Button size="lg" variant="secondary" onClick={onRestart}>
            Walk it again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
