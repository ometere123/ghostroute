import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { canCompile } from "./compileGate";
import {
  CompileRequestSchema,
  MAX_DIRECTION_TEXT_LENGTH,
  MIN_DIRECTION_TEXT_LENGTH,
} from "../schemas/index";

describe("canCompile", () => {
  it("handles boundary lengths", () => {
    expect(canCompile("")).toBe(false);
    expect(canCompile("a".repeat(9))).toBe(false);
    expect(canCompile("a".repeat(10))).toBe(true);
    expect(canCompile("a".repeat(MAX_DIRECTION_TEXT_LENGTH))).toBe(true);
    expect(canCompile("a".repeat(MAX_DIRECTION_TEXT_LENGTH + 1))).toBe(false);
  });

  it("does not trim whitespace (matches the schema)", () => {
    expect(canCompile(" ".repeat(10))).toBe(true);
  });

  // Property 1: Compile action gating
  // **Validates: Requirements 1.3**
  it("Property 1: enabled iff length is within [10, 10000], matching CompileRequestSchema", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: MIN_DIRECTION_TEXT_LENGTH - 1 }),
          fc.string({ minLength: MIN_DIRECTION_TEXT_LENGTH, maxLength: 500 }),
          fc.string({
            minLength: MAX_DIRECTION_TEXT_LENGTH + 1,
            maxLength: MAX_DIRECTION_TEXT_LENGTH + 50,
          }),
        ),
        (text) => {
          const enabled = canCompile(text);
          if (text.length < MIN_DIRECTION_TEXT_LENGTH) expect(enabled).toBe(false);
          else if (text.length <= MAX_DIRECTION_TEXT_LENGTH) expect(enabled).toBe(true);
          else expect(enabled).toBe(false);
          expect(enabled).toBe(CompileRequestSchema.safeParse({ text }).success);
        },
      ),
      { numRuns: 100 },
    );
  });
});
