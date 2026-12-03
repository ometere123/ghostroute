// Navigation state machine. Pure and deterministic: no I/O, no hidden clock.
// Time and route identity are passed in by the caller (architecture.md).
import { NavigationActionSchema, NavigationStateSchema } from "../schemas/index";
import type { NavigationAction, NavigationState, RecoveryEvent } from "../types/index";

/** Fixed message shown when the author wrote no recovery text (Requirement 11.2). */
export const RECOVERY_FALLBACK_MESSAGE =
  "The author has not provided recovery instructions for this step. Consider contacting the person who shared this route.";

/** Caller-supplied context for recording a recovery event (Requirement 11.4). */
export interface TransitionContext {
  routeId: string;
  routeVersion: number;
  /** ISO 8601 date-time. Supplied by the caller so core never reads the clock. */
  now: string;
}

export class InvalidTransitionError extends Error {
  readonly status: NavigationState["status"];
  readonly actionType: string;
  constructor(status: NavigationState["status"], actionType: string, reason?: string) {
    super(
      `Invalid navigation transition: ${actionType} in ${status}${reason ? ` (${reason})` : ""}`,
    );
    this.name = "InvalidTransitionError";
    this.status = status;
    this.actionType = actionType;
  }
}

export type TransitionResult =
  | { ok: true; state: NavigationState }
  | { ok: false; error: InvalidTransitionError };

/** A fresh IDLE state for a route with `totalCheckpoints` checkpoints. */
export function createInitialState(totalCheckpoints: number): NavigationState {
  return NavigationStateSchema.parse({
    status: "IDLE",
    currentCheckpointIndex: 0,
    totalCheckpoints,
    recoveryEvents: [],
  });
}

/**
 * Pure transition. Throws InvalidTransitionError for any edge not in the
 * design diagram. It never skips checkpoints and never reroutes.
 *
 * `context` is only used by REPORT_UNCERTAIN, to record a recovery event.
 */
export function transition(
  state: NavigationState,
  action: NavigationAction,
  context?: TransitionContext,
): NavigationState {
  const s = NavigationStateSchema.parse(state);
  const a = NavigationActionSchema.parse(action);
  const { status, currentCheckpointIndex: i, totalCheckpoints: n } = s;

  if (status === "COMPLETE") {
    throw new InvalidTransitionError(status, a.type, "journey is complete");
  }
  if (n < 1 || i >= n) {
    throw new InvalidTransitionError(status, a.type, "checkpoint index out of range");
  }

  switch (status) {
    case "IDLE":
      if (a.type === "START") return { ...s, status: "ACTIVE" };
      break;
    case "ACTIVE":
      if (a.type === "CONFIRM") return { ...s, status: "CHECKPOINT_CONFIRMED" };
      if (a.type === "REPORT_UNCERTAIN") {
        const recoveryEvents: RecoveryEvent[] = context
          ? [
              ...s.recoveryEvents,
              {
                routeId: context.routeId,
                routeVersion: context.routeVersion,
                checkpointIndex: i,
                timestamp: context.now,
              },
            ]
          : s.recoveryEvents;
        return { ...s, status: "UNCERTAIN", recoveryEvents };
      }
      break;
    case "CHECKPOINT_CONFIRMED":
      if (a.type === "ADVANCE") {
        return i < n - 1
          ? { ...s, status: "ACTIVE", currentCheckpointIndex: i + 1 }
          : { ...s, status: "COMPLETE" };
      }
      break;
    case "UNCERTAIN":
      // The confirm action stays available while uncertain (Requirement 11.3).
      if (a.type === "CONFIRM") return { ...s, status: "CHECKPOINT_CONFIRMED" };
      if (a.type === "BACK") return { ...s, status: "ACTIVE" };
      break;
  }
  throw new InvalidTransitionError(status, a.type);
}

/** Non-throwing variant of `transition`. */
export function tryTransition(
  state: NavigationState,
  action: NavigationAction,
  context?: TransitionContext,
): TransitionResult {
  try {
    return { ok: true, state: transition(state, action, context) };
  } catch (e) {
    if (e instanceof InvalidTransitionError) return { ok: false, error: e };
    throw e;
  }
}

/** Actions the UI may offer in this state. UNCERTAIN always includes CONFIRM. */
export function availableActions(state: NavigationState): NavigationAction["type"][] {
  switch (state.status) {
    case "IDLE":
      return ["START"];
    case "ACTIVE":
      return ["CONFIRM", "REPORT_UNCERTAIN"];
    case "CHECKPOINT_CONFIRMED":
      return ["ADVANCE"];
    case "UNCERTAIN":
      return ["CONFIRM", "BACK"];
    case "COMPLETE":
      return [];
  }
}

/**
 * Index of the single checkpoint to display, or null when none applies.
 * In ACTIVE and UNCERTAIN this is always a valid index (Property 18).
 */
export function visibleCheckpointIndex(state: NavigationState): number | null {
  if (state.status !== "ACTIVE" && state.status !== "UNCERTAIN") return null;
  return state.currentCheckpointIndex;
}

/** Number of confirmed checkpoints, for the "i of N" progress display (Requirement 10.4). */
export function confirmedCount(state: NavigationState): number {
  switch (state.status) {
    case "IDLE":
    case "ACTIVE":
    case "UNCERTAIN":
      return state.currentCheckpointIndex;
    case "CHECKPOINT_CONFIRMED":
      return state.currentCheckpointIndex + 1;
    case "COMPLETE":
      return state.totalCheckpoints;
  }
}

/**
 * Recovery text for a checkpoint: only the author's text, or the fixed
 * fallback. Never generates a direction (Requirements 11.1, 11.2).
 */
export function getRecoveryText(checkpoint: { recoveryInstructions?: string }): string {
  const text = checkpoint.recoveryInstructions;
  return text !== undefined && text.trim().length > 0 ? text : RECOVERY_FALLBACK_MESSAGE;
}
