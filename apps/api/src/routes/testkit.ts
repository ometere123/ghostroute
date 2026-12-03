// Shared helpers for API integration and property tests. Synthetic data only.
import type { Checkpoint } from "@ghostroute/core";
import { createServer, Agent, type RequestListener, type Server } from "node:http";
import supertest from "supertest";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { createLogger } from "../logger";

// supertest's request(app) opens a new server and TCP connection per request. Property tests make
// thousands of requests (and build a fresh app per run), which exhausts Windows ephemeral ports
// (EADDRINUSE). Instead, ONE listening server per test process dispatches to the right app via an
// internal header, and requests reuse connections through a keep-alive agent.
const apps = new Map<string, RequestListener>();
const ids = new WeakMap<object, string>();
const keepAlive = new Agent({ keepAlive: true, maxSockets: 8 });
const APP_HEADER = "x-test-app-id";
let shared: Server | undefined;

function sharedServer(): Server {
  if (!shared) {
    shared = createServer((req, res) => {
      const target = apps.get(String(req.headers[APP_HEADER]));
      if (!target) {
        res.statusCode = 500;
        res.end("unknown test app");
        return;
      }
      delete req.headers[APP_HEADER];
      target(req, res);
    });
    shared.listen(0, "127.0.0.1");
    shared.unref();
  }
  return shared;
}

type Requester = ReturnType<typeof supertest>;

export function request(app: Parameters<typeof supertest>[0]): Requester {
  if (typeof app !== "function") return supertest(app); // already a server
  let id = ids.get(app);
  if (!id) {
    id = String(apps.size);
    ids.set(app, id);
    apps.set(id, app as unknown as RequestListener);
  }
  const st = supertest(sharedServer());
  const methods = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
  const wrapped: Record<string, unknown> = {};
  for (const m of methods) {
    wrapped[m] = (url: string) =>
      (st[m](url).set(APP_HEADER, id as string) as unknown as { agent(a: Agent): unknown }).agent(keepAlive);
  }
  return wrapped as unknown as Requester;
}
export const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const tokenFromShareUrl = (shareUrl: string) => new URL(shareUrl).searchParams.get("token") as string;

export function makeCheckpoints(
  shapes: { instruction: string; cues: string[]; recovery?: string }[],
  base = 0,
): Checkpoint[] {
  let next = base;
  return shapes.map((s) => ({
    id: uuid(next++),
    instruction: s.instruction,
    landmarkCues: s.cues.map((description) => ({ id: uuid(next++), description })),
    ...(s.recovery !== undefined ? { recoveryInstructions: s.recovery } : {}),
  }));
}

export const sampleCheckpoints = makeCheckpoints([
  { instruction: "Start at the blue gate", cues: ["Blue gate"] },
  { instruction: "Turn left at the kiosk", cues: ["Kiosk"], recovery: "Ask at the shop" },
]);

export const sampleCheckpointsV2 = makeCheckpoints(
  [
    { instruction: "Start at the blue gate", cues: ["Blue gate"] },
    { instruction: "Turn left at the new kiosk", cues: ["New kiosk"], recovery: "Ask at the shop" },
    { instruction: "Stop at the green door", cues: ["Green door"] },
  ],
  100,
);

export const DIRECTIONS =
  "From the junction, turn left at the blue gate. Then walk past the kiosk with the red umbrella. " +
  "Turn right at the big mango tree and stop at the green door.";

export interface TestApp {
  raw: ReturnType<typeof createDatabase>;
  app: ReturnType<typeof createApp>["app"];
  context: ReturnType<typeof createApp>["context"];
  /** Move the injected clock forward. */
  advance(ms: number): void;
}

/** In-memory SQLite app with generous rate limits and a controllable clock. */
export function createTestApp(startMs = Date.parse("2025-01-01T00:00:00.000Z")): TestApp {
  let clock = startMs;
  const raw = createDatabase(":memory:");
  const { app, context } = createApp({
    db: raw,
    logger: createLogger(() => {}),
    rateLimits: {
      general: 1_000_000,
      tokenBearing: 1_000_000,
      reports: 1_000_000,
      compile: 1_000_000,
      createRoute: 1_000_000,
    },
    webOrigin: "https://app.example.test",
    now: () => new Date(clock),
  });
  return { raw, app, context, advance: (ms) => void (clock += ms) };
}

export interface CreatedRoute {
  routeId: string;
  author: string;
  recipient: string;
}

export async function createRoute(
  t: TestApp,
  checkpoints: Checkpoint[] = sampleCheckpoints,
  name = "Market road",
): Promise<CreatedRoute> {
  const res = await request(t.app).post("/api/routes").send({ name, checkpoints });
  if (res.status !== 201) throw new Error(`create failed: ${res.status}`);
  return {
    routeId: res.body.routeId as string,
    author: res.body.token as string,
    recipient: tokenFromShareUrl(res.body.shareUrl as string),
  };
}

const TABLES = ["routes", "route_versions", "capability_tokens", "reports", "idempotency_keys"] as const;

/** Row count per table, to assert that rejected requests wrote nothing. */
export function rowCounts(raw: TestApp["raw"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const table of TABLES) {
    out[table] = (raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  }
  return out;
}
