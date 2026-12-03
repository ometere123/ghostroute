import { defineConfig } from "vitest/config";

// Tests start a local workerd (Miniflare) with D1 and run 100+ property cases against it.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // One workerd per test file; keep files isolated and sequential to stay light on Windows.
    pool: "forks",
    poolOptions: { forks: { singleFork: false } },
  },
});
