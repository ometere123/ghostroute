/** Pure versioning helpers (Requirements 5.5, 14.2, 14.3). No I/O. */

export type VersionStatus = "CURRENT" | "SUPERSEDED";

export interface VersionLike {
  readonly versionNumber: number;
  readonly status: VersionStatus;
}

function assertValidVersionNumber(n: unknown): asserts n is number {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) {
    throw new RangeError(`Invalid version number: ${String(n)}`);
  }
}

/** Previous highest + 1, or 1 when there are no prior versions. */
export function nextVersionNumber(existingVersionNumbers: readonly number[]): number {
  let max = 0;
  for (const n of existingVersionNumbers) {
    assertValidVersionNumber(n);
    if (n > max) max = n;
  }
  return max + 1;
}

/**
 * Returns a new array where every version with a number lower than
 * `newVersionNumber` is SUPERSEDED. Other entries are copied unchanged.
 * The input array and its objects are never mutated.
 */
export function supersedeVersions<T extends VersionLike>(
  versions: readonly T[],
  newVersionNumber: number,
): T[] {
  assertValidVersionNumber(newVersionNumber);
  return versions.map((v) =>
    v.versionNumber < newVersionNumber ? { ...v, status: "SUPERSEDED" as const } : { ...v },
  );
}
