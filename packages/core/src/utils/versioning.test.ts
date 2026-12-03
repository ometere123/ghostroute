import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { nextVersionNumber, supersedeVersions, type VersionLike } from "./versioning";

describe("nextVersionNumber", () => {
  it("returns 1 when empty", () => {
    expect(nextVersionNumber([])).toBe(1);
  });
  it("returns max + 1 regardless of order or gaps", () => {
    expect(nextVersionNumber([3, 1, 7])).toBe(8);
  });
  it.each([[0], [-1], [1.5], [Number.NaN]])("rejects invalid input %s", (bad) => {
    expect(() => nextVersionNumber([1, bad])).toThrow(RangeError);
  });
});

describe("supersedeVersions", () => {
  it("supersedes lower versions without mutating input", () => {
    const input: VersionLike[] = [
      { versionNumber: 1, status: "CURRENT" },
      { versionNumber: 2, status: "CURRENT" },
    ];
    const out = supersedeVersions(input, 2);
    expect(out.map((v) => v.status)).toEqual(["SUPERSEDED", "CURRENT"]);
    expect(input.map((v) => v.status)).toEqual(["CURRENT", "CURRENT"]);
  });
  it("rejects invalid new version number", () => {
    expect(() => supersedeVersions([], 0)).toThrow(RangeError);
  });
});

// Property 10: Version monotonicity
// **Validates: Requirements 5.5, 14.2**
describe("Property 10: Version monotonicity", () => {
  it("new version is previous highest + 1, or 1 if none; input not mutated", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 1_000_000 })), (existing) => {
        const snapshot = [...existing];
        const next = nextVersionNumber(existing);
        expect(next).toBe(existing.length === 0 ? 1 : Math.max(...existing) + 1);
        expect(existing).toEqual(snapshot);
      }),
      { numRuns: 100 },
    );
  });

  it("repeated publishes yield a strictly increasing sequence and supersede priors immutably", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (publishes) => {
        let versions: VersionLike[] = [];
        let prev = 0;
        for (let i = 0; i < publishes; i++) {
          const n = nextVersionNumber(versions.map((v) => v.versionNumber));
          expect(n).toBe(prev + 1);
          const before = JSON.stringify(versions);
          const next = [...versions, { versionNumber: n, status: "CURRENT" as const }];
          const updated = supersedeVersions(next, n);
          expect(JSON.stringify(versions)).toBe(before);
          expect(updated.filter((v) => v.status === "CURRENT").map((v) => v.versionNumber)).toEqual([n]);
          versions = updated;
          prev = n;
        }
      }),
      { numRuns: 100 },
    );
  });
});
