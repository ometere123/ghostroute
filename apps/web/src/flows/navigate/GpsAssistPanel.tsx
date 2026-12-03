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
import { useEffect } from 'react';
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
      <Card tone="cream" className="mt-4" data-testid="gps-panel" role="status">
        <p className="text-lg font-semibold">{NO_ANCHOR_MESSAGE}</p>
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
      ? `You may be close${cueText ? ` — look for ${cueText}` : ''}. Tap "I'm here" when you see it.`
      : (hint?.label ?? null);

  return (
    <Card tone="cream" className="mt-4" data-testid="gps-panel">
      <p className="font-display text-base font-semibold">GPS assist</p>
      <p className="mt-1 text-lg" role="status" data-testid="gps-state">
        {STATE_LABEL[state]}
      </p>
      {fix ? (
        <p className="mt-1 text-base" data-testid="gps-accuracy">
          Accuracy: about {Math.round(fix.accuracyM)} m
        </p>
      ) : null}
      {verdict && verdict.distanceM !== null && verdict.reason !== 'INVALID_FIX' ? (
        <p className="mt-1 text-base" data-testid="gps-distance">
          Distance to this point: {formatStraightLineDistance(verdict.distanceM)}
        </p>
      ) : null}
      {hintText ? (
        <p className="mt-2 text-lg font-semibold" data-testid="gps-hint">
          {hintText}
        </p>
      ) : null}
      <p className="mt-2 text-sm">GPS is only a hint. Always check the landmarks yourself.</p>
    </Card>
  );
}
