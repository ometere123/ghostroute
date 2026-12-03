// Route graph validator. Pure and deterministic: no I/O, no clock, no randomness.
//
// The Checkpoint schema carries no explicit next-links. Route order is the array order
// (architecture invariant 5), so the implied graph has an edge from the checkpoint at
// index i to the checkpoint at index i + 1, keyed by checkpoint id. A well-formed route
// is therefore a single acyclic chain. Repeated ids collapse nodes together, which is
// how cycles, unreachable (orphan) nodes and dead ends can appear.
import type { Checkpoint } from "../types/index";

export const MIN_CHECKPOINTS = 2;

export type GraphErrorCode =
  | "TOO_FEW_CHECKPOINTS"
  | "DUPLICATE_ID"
  | "CYCLE"
  | "ORPHAN"
  | "DEAD_END"
  | "EMPTY_INSTRUCTION"
  | "NO_LANDMARK_CUE"
  | "EMPTY_LANDMARK_CUE";

export interface GraphError {
  code: GraphErrorCode;
  /** Index of the offending checkpoint, or null for route-level errors. */
  checkpointIndex: number | null;
  /** Id of the offending checkpoint, or null for route-level errors. */
  checkpointId: string | null;
  /** Index of the blank cue within the checkpoint (EMPTY_LANDMARK_CUE only). */
  cueIndex?: number;
  /** Ids on the cycle (CYCLE only). */
  checkpointIds?: string[];
  /** Actionable, human-readable text suitable for inline display. */
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: GraphError[];
}

function label(index: number): string {
  return `Checkpoint ${index + 1}`;
}

export function validateGraph(checkpoints: Checkpoint[]): ValidationResult {
  const errors: GraphError[] = [];
  const n = checkpoints.length;

  if (n < MIN_CHECKPOINTS) {
    errors.push({
      code: "TOO_FEW_CHECKPOINTS",
      checkpointIndex: null,
      checkpointId: null,
      message: `A route needs at least ${MIN_CHECKPOINTS} checkpoints. Add ${MIN_CHECKPOINTS - n} more.`,
    });
  }

  // Per-checkpoint content rules.
  checkpoints.forEach((cp, i) => {
    if (cp.instruction.trim().length === 0) {
      errors.push({
        code: "EMPTY_INSTRUCTION",
        checkpointIndex: i,
        checkpointId: cp.id,
        message: `${label(i)} has no instruction. Write what the traveler should do here.`,
      });
    }
    cp.landmarkCues.forEach((cue, j) => {
      if (cue.description.trim().length === 0) {
        errors.push({
          code: "EMPTY_LANDMARK_CUE",
          checkpointIndex: i,
          checkpointId: cp.id,
          cueIndex: j,
          message: `${label(i)} has a blank landmark cue (cue ${j + 1}). Describe the landmark or remove the cue.`,
        });
      }
    });
    if (cp.landmarkCues.length === 0) {
      errors.push({
        code: "NO_LANDMARK_CUE",
        checkpointIndex: i,
        checkpointId: cp.id,
        message: `${label(i)} has no landmark cue. Add at least one landmark the traveler can recognise.`,
      });
    }
  });

  // Duplicate ids: report every repeat after the first occurrence.
  const firstIndex = new Map<string, number>();
  checkpoints.forEach((cp, i) => {
    const first = firstIndex.get(cp.id);
    if (first === undefined) {
      firstIndex.set(cp.id, i);
    } else {
      errors.push({
        code: "DUPLICATE_ID",
        checkpointIndex: i,
        checkpointId: cp.id,
        message: `${label(i)} reuses the id of ${label(first).toLowerCase()}. Each checkpoint must be a separate step.`,
      });
    }
  });

  // Implied graph: id -> successor ids (in array order, deduplicated).
  const nodes = [...firstIndex.keys()];
  const successors = new Map<string, string[]>();
  nodes.forEach((id) => successors.set(id, []));
  for (let i = 0; i + 1 < n; i++) {
    const out = successors.get(checkpoints[i]!.id)!;
    const to = checkpoints[i + 1]!.id;
    if (!out.includes(to)) out.push(to);
  }

  // Cycle detection: iterative DFS with white/grey/black colouring. Each back edge is one cycle.
  const color = new Map<string, 0 | 1 | 2>();
  nodes.forEach((id) => color.set(id, 0));
  const reportedCycles = new Set<string>();
  for (const start of nodes) {
    if (color.get(start) !== 0) continue;
    const path: string[] = [];
    const stack: Array<{ id: string; next: number }> = [{ id: start, next: 0 }];
    color.set(start, 1);
    path.push(start);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const out = successors.get(frame.id)!;
      if (frame.next >= out.length) {
        color.set(frame.id, 2);
        stack.pop();
        path.pop();
        continue;
      }
      const to = out[frame.next++]!;
      const c = color.get(to);
      if (c === 0) {
        color.set(to, 1);
        path.push(to);
        stack.push({ id: to, next: 0 });
      } else if (c === 1) {
        const ids = path.slice(path.indexOf(to));
        const key = [...ids].sort().join("|");
        if (!reportedCycles.has(key)) {
          reportedCycles.add(key);
          const at = firstIndex.get(to)!;
          const names = ids.map((id) => label(firstIndex.get(id)!)).join(" → ");
          errors.push({
            code: "CYCLE",
            checkpointIndex: at,
            checkpointId: to,
            checkpointIds: ids,
            message: `${names} → ${label(at)} loops back on itself. A route must move forward and never return to an earlier checkpoint.`,
          });
        }
      }
    }
  }

  if (n > 0) {
    // Orphans: not reachable from the entry (first) checkpoint.
    const entry = checkpoints[0]!.id;
    const seen = new Set<string>([entry]);
    const queue = [entry];
    while (queue.length > 0) {
      for (const to of successors.get(queue.shift()!)!) {
        if (!seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    // Dead ends: no outgoing edge, and not the final checkpoint.
    const finalId = checkpoints[n - 1]!.id;
    for (const id of nodes) {
      const i = firstIndex.get(id)!;
      if (!seen.has(id)) {
        errors.push({
          code: "ORPHAN",
          checkpointIndex: i,
          checkpointId: id,
          message: `${label(i)} cannot be reached from the first checkpoint. Connect it to the route or remove it.`,
        });
      }
      if (successors.get(id)!.length === 0 && id !== finalId) {
        errors.push({
          code: "DEAD_END",
          checkpointIndex: i,
          checkpointId: id,
          message: `${label(i)} leads nowhere and is not the last checkpoint. Link it to the next step or make it the end of the route.`,
        });
      }
    }
  }

  errors.sort((a, b) => (a.checkpointIndex ?? -1) - (b.checkpointIndex ?? -1));
  return { valid: errors.length === 0, errors };
}
