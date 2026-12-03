// Pure checkpoint list editor ops (Requirements 4.1-4.3). No I/O, no randomness: ids come in with the checkpoint.
import { MAX_CHECKPOINTS } from "../schemas/index";
import type { Checkpoint } from "../types/index";

const MIN_CHECKPOINTS = 2;

export type EditorErrorCode =
  | "MIN_CHECKPOINTS"
  | "MAX_CHECKPOINTS"
  | "INDEX_OUT_OF_RANGE"
  | "AT_BOUNDARY";

export type EditorResult =
  | { ok: true; checkpoints: Checkpoint[] }
  | { ok: false; error: EditorErrorCode; message: string; checkpoints: Checkpoint[] };

const fail = (list: readonly Checkpoint[], error: EditorErrorCode, message: string): EditorResult => ({
  ok: false,
  error,
  message,
  checkpoints: [...list],
});

const validIndex = (list: readonly Checkpoint[], i: number): boolean =>
  Number.isInteger(i) && i >= 0 && i < list.length;

/** Insert at `atIndex` (default: end). Index is clamped-checked: must be within 0..N. */
export function addCheckpoint(
  list: readonly Checkpoint[],
  checkpoint: Checkpoint,
  atIndex: number = list.length,
): EditorResult {
  if (!Number.isInteger(atIndex) || atIndex < 0 || atIndex > list.length) {
    return fail(list, "INDEX_OUT_OF_RANGE", "Index is outside the checkpoint list.");
  }
  if (list.length >= MAX_CHECKPOINTS) {
    return fail(list, "MAX_CHECKPOINTS", `A route can have at most ${MAX_CHECKPOINTS} checkpoints.`);
  }
  const next = [...list];
  next.splice(atIndex, 0, checkpoint);
  return { ok: true, checkpoints: next };
}

/** Blocked when the removal would leave fewer than 2 checkpoints. */
export function removeCheckpoint(list: readonly Checkpoint[], index: number): EditorResult {
  if (!validIndex(list, index)) {
    return fail(list, "INDEX_OUT_OF_RANGE", "Index is outside the checkpoint list.");
  }
  if (list.length - 1 < MIN_CHECKPOINTS) {
    return fail(list, "MIN_CHECKPOINTS", "A route needs at least 2 checkpoints.");
  }
  return { ok: true, checkpoints: list.filter((_, i) => i !== index) };
}

function swap(list: readonly Checkpoint[], a: number, b: number): Checkpoint[] {
  const next = [...list];
  const tmp = next[a]!;
  next[a] = next[b]!;
  next[b] = tmp;
  return next;
}

/** Swap with the previous checkpoint. Error at index 0. */
export function moveCheckpointUp(list: readonly Checkpoint[], index: number): EditorResult {
  if (!validIndex(list, index)) {
    return fail(list, "INDEX_OUT_OF_RANGE", "Index is outside the checkpoint list.");
  }
  if (index === 0) return fail(list, "AT_BOUNDARY", "Checkpoint is already first.");
  return { ok: true, checkpoints: swap(list, index, index - 1) };
}

/** Swap with the next checkpoint. Error at the last index. */
export function moveCheckpointDown(list: readonly Checkpoint[], index: number): EditorResult {
  if (!validIndex(list, index)) {
    return fail(list, "INDEX_OUT_OF_RANGE", "Index is outside the checkpoint list.");
  }
  if (index === list.length - 1) return fail(list, "AT_BOUNDARY", "Checkpoint is already last.");
  return { ok: true, checkpoints: swap(list, index, index + 1) };
}

/** Shallow-merge `patch` into the checkpoint at `index`. The id cannot be changed. */
export function updateCheckpoint(
  list: readonly Checkpoint[],
  index: number,
  patch: Partial<Omit<Checkpoint, "id">>,
): EditorResult {
  if (!validIndex(list, index)) {
    return fail(list, "INDEX_OUT_OF_RANGE", "Index is outside the checkpoint list.");
  }
  const next = [...list];
  next[index] = { ...next[index]!, ...patch, id: next[index]!.id };
  return { ok: true, checkpoints: next };
}
