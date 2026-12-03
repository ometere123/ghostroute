// GPS assistance is a UI hint only (Requirement 22.5). `gpsAssist` returns a
// hint object, never a NavigationState, and has no access to `transition`.
import type { NavigationState } from "../types/index";
import type { ProximityVerdict } from "./proximity";

export interface GpsHint {
  /** Whether to show a "you seem to be near" hint. Never confirms anything. */
  showNearHint: boolean;
  /** Short display text, or null when there is nothing to say. */
  label: string | null;
}

/** Hint for the current screen. Reads state and verdict; changes neither. */
export function gpsAssist(state: Readonly<NavigationState>, verdict: Readonly<ProximityVerdict>): GpsHint {
  const onCheckpoint = state.status === "ACTIVE" || state.status === "UNCERTAIN";
  if (!onCheckpoint) return { showNearHint: false, label: null };
  switch (verdict.kind) {
    case "near":
      return { showNearHint: true, label: "You may be near this landmark. Tap \"I'm here\" once you see it." };
    case "not-near":
      return { showNearHint: false, label: "You may not be at this landmark yet." };
    case "uncertain":
      return { showNearHint: false, label: "GPS is not precise enough to tell." };
    case "no-anchor":
      return { showNearHint: false, label: null };
  }
}
