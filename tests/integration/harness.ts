// Cross-package integration harness (task 38). Starts the REAL API next to the REAL web API client.
// It lives at the repo root because apps/web must not import apps/api.
//
// STABLE API (other test files depend on this; extend, do not change):
//
//   startTestApi(): Promise<TestApi>
//     Starts apps/api `createApp` on one http server (127.0.0.1, random port) with a fresh in-memory
//     SQLite database, WEB_ORIGIN "http://localhost:5173" and effectively unlimited rate limits.
//     Returns { baseUrl, close, raw }:
//       baseUrl  e.g. "http://127.0.0.1:54321" (no trailing slash)
//       close()  stops the server, drops open connections and closes the database. Safe to call twice.
//       raw      the better-sqlite3 handle, for asserting row counts. Do not write through it.
//
//   makeClient(baseUrl): ApiClient
//     The real web client: createApiClient({ baseUrl, fetch: globalThis.fetch }).
//
//   routeBaseUrlFetch(baseUrl): () => void
//     The web app's default client (the one the screens use) calls relative URLs such as "/api/compile".
//     This replaces globalThis.fetch with a wrapper that sends those to `baseUrl` over real HTTP, and
//     returns a function that restores the original. Call the restore function in afterEach/afterAll.
//
//   rowCounts(raw): Record<string, number>
//     Row count of routes, route_versions, capability_tokens, reports and idempotency_keys.
//
// Run with `npm run test:integration` (config: tests/integration/vitest.config.ts: jsdom + fake-indexeddb).
// Test data is synthetic. Never log tokens.
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiClient, type ApiClient } from '../../apps/web/src/api/client';
import { createApp } from '../../apps/api/src/app';
import { createDatabase } from '../../apps/api/src/db/client';
import { createLogger } from '../../apps/api/src/logger';

export const TEST_WEB_ORIGIN = 'http://localhost:5173';

export interface TestApi {
  baseUrl: string;
  close(): Promise<void>;
  raw: ReturnType<typeof createDatabase>;
}

export async function startTestApi(): Promise<TestApi> {
  const raw = createDatabase(':memory:');
  const { app } = createApp({
    db: raw,
    logger: createLogger(() => {}),
    rateLimits: {
      general: 1_000_000,
      tokenBearing: 1_000_000,
      reports: 1_000_000,
      compile: 1_000_000,
      createRoute: 1_000_000,
    },
    webOrigin: TEST_WEB_ORIGIN,
  });
  const server: Server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  let closed = false;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    raw,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      raw.close();
    },
  };
}

export function makeClient(baseUrl: string): ApiClient {
  return createApiClient({ baseUrl, fetch: globalThis.fetch });
}

export function routeBaseUrlFetch(baseUrl: string): () => void {
  const original = globalThis.fetch;
  const base = baseUrl.replace(/\/+$/, '');
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    original(typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input, init)) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

const TABLES = ['routes', 'route_versions', 'capability_tokens', 'reports', 'idempotency_keys'] as const;

export function rowCounts(raw: TestApi['raw']): Record<string, number> {
  const out: Record<string, number> = {};
  for (const table of TABLES) {
    out[table] = (raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  }
  return out;
}
