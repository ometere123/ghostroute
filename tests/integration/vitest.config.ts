import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('../..', import.meta.url));

// Cross-package integration tests: real API (in-memory SQLite) + real web code in jsdom with fake IndexedDB.
export default defineConfig({
  root,
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: { '@ghostroute/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    include: ['tests/integration/**/*.test.{ts,tsx}'],
    setupFiles: ['fake-indexeddb/auto'],
    testTimeout: 30_000,
    // better-sqlite3 is a native module; run files in separate forks.
    pool: 'forks',
  },
});
