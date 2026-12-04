// Optional GPS assist for the current checkpoint (Requirements 22.1 to 22.7). Display only.
//
// It shows a state, the fix accuracy, a straight-line distance and a hint. It never confirms a checkpoint:
// "I'm here" stays the only way to advance. The panel is mounted only while the journey is ACTIVE, so the
// watch stops when the journey is paused (UNCERTAIN), completed or the screen unmounts. Coordinates are
// never sent anywhere.
import {
  formatStraightLineDistance,
  gpsAssist,
  proximityVerdict,
  type GeographicAnchor,
  type NavigationState,
} from '@ghostroute/core';
import { useEffect, type ReactNode } from 'react';
import { SatelliteIllustration } from '../../components/illustrated/GeoIllustrations';
import { Card } from '../../components/ui';
import {
  PROXIMITY_MAX_ACCURACY_M,
  PROXIMITY_MAX_FIX_AGE_MS,
  PROXIMITY_THRESHOLD_M,
  type GeoFix,
  type GeoState,
} from '../../geo/geolocationService';
import { useGeolocation } from '../../hooks/useGeolocation';

export const NO_ANCHOR_MESSAGE = 'No GPS point for this step — follow the landmarks';

const STATE_LABEL: Record<GeoState, string> = {
  idle: 'GPS assist is starting',
  prompting: 'Waiting for your location. Allow location access if your browser asks.',
  granted: 'GPS is working',
  denied: 'Location access is off. You can still follow the landmarks.',
  unavailable: 'GPS is not available right now. You can still follow the landmarks.',
  'poor-accuracy': 'GPS is not precise enough here',
  error: 'GPS had a problem. You can still follow the landmarks.',
};

// Fill + Ink text; the icon shape differs per tone so state never relies on colour alone.
const CHECK = <path d="M3 8.5l3.2 3L13 4.5" />;
const WARN = <path d="M8 2l6 11H2L8 2zM8 6.5v3M8 11.5v.01" />;
const GHOST = <path d="M3 14V7a5 5 0 0110 0v7l-1.7-1.5L9.7 14 8 12.5 6.3 14l-1.6-1.5L3 14z" />;
const WAIT = <path d="M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v3.2l2 1.3" />;
const STATE_TONE: Record<GeoState, { bg: string; icon: ReactNode }> = {
  idle: { bg: 'bg-paper', icon: WAIT },
  prompting: { bg: 'bg-paper', icon: WAIT },
  granted: { bg: 'bg-leafGreen-tint', icon: CHECK },
  denied: { bg: 'bg-ghostPurple-tint', icon: GHOST },
  unavailable: { bg: 'bg-ghostPurple-tint', icon: GHOST },
  'poor-accuracy': { bg: 'bg-sunshine-tint', icon: WARN },
  error: { bg: 'bg-ghostPurple-tint', icon: GHOST },
};

/** Cues are stored as written ("blue gate" or "the blue gate"); add "the" only when no article leads. */
function withArticle(cue: string): string {
  const t = cue.trim();
  return /^(the|a|an|your|this|that)\s/i.test(t) ? t : `the ${t}`;
}

export interface GpsAssistPanelProps {
  navState: NavigationState;
  anchor: GeographicAnchor | undefined;
  /** The first landmark cue of the current checkpoint, used in the hint. */
  cueText?: string | undefined;
  /** Reports the latest fix to the screen (for the map). Called with null when watching ends. */
  onFix?: (fix: GeoFix | null) => void;
}

export function GpsAssistPanel({ navState, anchor, cueText, onFix }: GpsAssistPanelProps) {
  const geo = useGeolocation();
  const { start, stop, fix, state } = geo;
  const hasAnchor = anchor !== undefined;

  useEffect(() => {
    if (!hasAnchor) return;
    start(); // the panel exists only because the traveler turned GPS assist on
    return stop;
  }, [hasAnchor, start, stop]);

  useEffect(() => {
    onFix?.(fix);
  }, [fix, onFix]);
  useEffect(() => () => onFix?.(null), [onFix]);

  if (!hasAnchor) {
    return (
      <Card tone="cream" className="mt-4 flex items-center gap-3 border-dashed shadow-sticker-sm" data-testid="gps-panel" role="status">
        <SatelliteIllustration size={44} className="opacity-70" />
        <p className="m-0 text-lg font-semibold">{NO_ANCHOR_MESSAGE}</p>
      </Card>
    );
  }

  const verdict = fix
    ? proximityVerdict({ ...fix }, anchor, {
        thresholdM: PROXIMITY_THRESHOLD_M,
        maxAccuracyM: PROXIMITY_MAX_ACCURACY_M,
        maxFixAgeMs: PROXIMITY_MAX_FIX_AGE_MS,
        now: Date.now(),
      })
    : null;
  const hint = verdict ? gpsAssist(navState, verdict) : null;
  const hintText =
    verdict?.kind === 'near'
      ? `${verdict.distanceM !== null && verdict.distanceM < 10 ? 'You are very close' : 'You may be close'}.${cueText ? ` Look for ${withArticle(cueText)}.` : ''} Tap "I'm here" when you see it.`
      : (hint?.label ?? null);

  const tone = STATE_TONE[state];
  return (
    <Card tone="ocean" className="mt-4 flex items-start gap-3" data-testid="gps-panel">
      <SatelliteIllustration size={56} />
      <div className="min-w-0 flex-1">
        <p className="m-0 font-display text-base font-semibold">GPS assist</p>
        <div className={`mt-1 flex items-start gap-2 rounded-md border-2 border-inkCharcoal p-2 ${tone.bg}`}>
          <svg viewBox="0 0 16 16" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="mt-0.5 shrink-0">
            {tone.icon}
          </svg>
          <p className="m-0 text-lg" role="status" data-testid="gps-state">
            {STATE_LABEL[state]}
          </p>
        </div>
        {fix ? (
          <p className="mt-2 text-base" data-testid="gps-accuracy">
            Accuracy: about {Math.round(fix.accuracyM)} m
          </p>
        ) : null}
        {verdict && verdict.distanceM !== null && verdict.reason !== 'INVALID_FIX' ? (
          <p className="mt-1 text-base" data-testid="gps-distance">
            Distance to this point: {formatStraightLineDistance(verdict.distanceM)}
          </p>
        ) : null}
        {hintText ? (
          <p className="mt-2 rounded-md border-2 border-inkCharcoal bg-paper p-2 text-lg font-semibold" data-testid="gps-hint">
            {hintText}
          </p>
        ) : null}
        <p className="mt-2 text-sm">GPS is only a hint. Always check the landmarks yourself.</p>
      </div>
    </Card>
  );
}
