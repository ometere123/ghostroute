// Test helpers for the Geo_Proxy. Synthetic data only. The key below is a fake marker, never a real key.
import type { GeoDeps } from "./geo";
import { createDatabase } from "../db/client";
import { createSqliteDatabase } from "../db/sqliteAdapter";
import { createLogger } from "../logger";

export const FAKE_KEY = "TESTKEY-not-a-real-geoapify-key-0123";

export interface FetchCall {
  url: string;
  host: string;
  path: string;
  params: Record<string, string>;
}

export type Responder = (call: FetchCall, n: number) => Response | Promise<Response> | Error;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export const AUTOCOMPLETE_BODY = {
  features: [
    { properties: { formatted: "Blue Gate Junction, Sampletown", result_type: "street" }, geometry: { type: "Point", coordinates: [3.3792, 6.5244] } },
    { properties: { name: "Kiosk Square" }, geometry: { type: "Point", coordinates: [3.38, 6.53] } },
  ],
};

export const REVERSE_BODY = {
  features: [{ properties: { formatted: "Green Door Lane, Sampletown" }, geometry: { type: "Point", coordinates: [3.39, 6.54] } }],
};

export const ROUTE_BODY = {
  features: [
    {
      properties: { distance: 1200, time: 900, legs: [{ steps: [{ instruction: { text: "Head north" }, from_index: 1 }] }] },
      geometry: { type: "LineString", coordinates: [[3.3792, 6.5244], [3.38, 6.53], [3.39, 6.54]] },
    },
  ],
};

/** Geoapify body per path, like the real provider. */
export function providerResponder(): Responder {
  return (call) => {
    if (call.path === "/v1/geocode/autocomplete") return json(AUTOCOMPLETE_BODY);
    if (call.path === "/v1/geocode/reverse") return json(REVERSE_BODY);
    if (call.path === "/v1/routing") return json(ROUTE_BODY);
    return json({}, 404);
  };
}

export function mockFetch(responder: Responder = providerResponder()): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: string | URL | { url: string }) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const call: FetchCall = { url: u.toString(), host: u.host, path: u.pathname, params: Object.fromEntries(u.searchParams) };
    calls.push(call);
    const out = await responder(call, calls.length);
    if (out instanceof Error) throw out;
    return out;
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export function makeGeoDeps(overrides: Partial<GeoDeps> & { env?: Record<string, string | undefined> } = {}) {
  const db = createSqliteDatabase(createDatabase(":memory:"));
  const lines: string[] = [];
  const logger = createLogger((_l, line) => void lines.push(line));
  const deps: GeoDeps = {
    db,
    env: { GEOAPIFY_API_KEY: FAKE_KEY },
    now: new Date("2025-03-01T12:00:00.000Z"),
    ipHash: "a".repeat(64),
    logger,
    ...overrides,
  };
  return { db, lines, deps };
}

export async function tableCount(db: ReturnType<typeof makeGeoDeps>["db"], table: string): Promise<number> {
  return (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).bind().first<{ n: number }>())?.n ?? 0;
}
