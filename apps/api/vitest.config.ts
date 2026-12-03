import { defineConfig } from "vitest/config";

// Property tests run 100+ cases each against a real in-memory database and exceed the 5 s default.
export default defineConfig({ test: { testTimeout: 60_000 } });

