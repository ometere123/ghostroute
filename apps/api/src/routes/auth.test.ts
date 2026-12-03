// Task 44: the authoritative authorization matrix for the API.
// Every token-protected endpoint x every kind of credential, with a fresh app per cell so that
// mutating endpoints (DELETE, rotate, publish) never contaminate each other.
//
// **Validates: Requirements 6.3, 6.6, 18.1**
//
// Body validation runs before authorization on publish/versions, POST report and PATCH report, so
// every request here carries a schema-valid body. That isolates the authorization decision.
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { createLogger } from "../logger";
import {
  bearer,
  createRoute,
  request,
  rowCounts,
  sampleCheckpointsV2,
  tokenFromShareUrl,
  uuid,
  type CreatedRoute,
  type TestApp,
} from "./testkit";

const START = Date.parse("2025-01-01T00:00:00.000Z");
const FORBIDDEN_MESSAGE = "This link or token is not valid.";
const UNKNOWN_TOKEN = "A".repeat(43);

type Method = "get" | "post" | "patch" | "delete";
interface Endpoint {
  name: string;
  method: Method;
  url: (routeId: string) => string;
  body?: object;
  /** Which capability type this endpoint accepts. */
  allows: "AUTHOR" | "RECIPIENT" | "BOTH";
  /** Statuses an authorized caller gets. */
  okStatus: number[];
}

const ENDPOINTS: Endpoint[] = [
  { name: "POST publish", method: "post", url: (r) => `/api/routes/${r}/publish`, body: { checkpoints: sampleCheckpointsV2 }, allows: "AUTHOR", okStatus: [200, 201] },
  { name: "POST versions", method: "post", url: (r) => `/api/routes/${r}/versions`, body: { checkpoints: sampleCheckpointsV2 }, allows: "AUTHOR", okStatus: [200, 201] },
  { name: "DELETE route", method: "delete", url: (r) => `/api/routes/${r}`, allows: "AUTHOR", okStatus: [200] },
  { name: "POST rotate", method: "post", url: (r) => `/api/routes/${r}/tokens/rotate`, body: {}, allows: "AUTHOR", okStatus: [200] },
  { name: "GET reports", method: "get", url: (r) => `/api/routes/${r}/reports`, allows: "AUTHOR", okStatus: [200] },
  // An authorized author reaches the handler, which finds no such report: 404, never 403.
  { name: "PATCH report", method: "patch", url: (r) => `/api/routes/${r}/reports/${uuid(1)}`, body: { status: "RESOLVED" }, allows: "AUTHOR", okStatus: [404] },
  { name: "GET route", method: "get", url: (r) => `/api/routes/${r}`, allows: "BOTH", okStatus: [200] },
  { name: "POST report", method: "post", url: (r) => `/api/routes/${r}/reports`, body: { checkpointIndex: 0, type: "BLOCKED_PATH" }, allows: "RECIPIENT", okStatus: [200, 201] },
];

interface Env extends TestApp {
  a: CreatedRoute;
  b: CreatedRoute;
  logs: string[];
  known: string[];
}

/** In-memory app with a capturing logger, a controllable clock and two synthetic routes. */
async function setup(): Promise<Env> {
  let clock = START;
  const logs: string[] = [];
  const raw = createDatabase(":memory:");
  const { app, context } = createApp({
    db: raw,
    logger: createLogger((_level, line) => void logs.push(line)),
    rateLimits: { general: 1_000_000, tokenBearing: 1_000_000, reports: 1_000_000, compile: 1_000_000, createRoute: 1_000_000 },
    webOrigin: "https://app.example.test",
    now: () => new Date(clock),
  });
  const t: TestApp = { raw, app, context, advance: (ms) => void (clock += ms) };
  const a = await createRoute(t);
  const b = await createRoute(t, sampleCheckpointsV2, "Other road");
  return { ...t, a, b, logs, known: [a.author, a.recipient, b.author, b.recipient] };
}

async function rotate(env: Env, expiresAt?: string): Promise<string> {
  const res = await request(env.app)
    .post(`/api/routes/${env.a.routeId}/tokens/rotate`)
    .set(bearer(env.a.author))
    .send(expiresAt ? { expiresAt } : {});
  expect(res.status).toBe(200);
  const token = tokenFromShareUrl(res.body.shareUrl);
  env.known.push(token);
  return token;
}

type Kind = "AUTHOR" | "RECIPIENT" | null; // capability type of route A the credential carries, if valid
interface Credential {
  name: string;
  /** Returns the presented token (null = no credential) and the capability it validly carries on route A. */
  prepare(env: Env): Promise<{ token: string | null; valid: Kind }>;
}

const CREDENTIALS: Credential[] = [
  { name: "none", prepare: async () => ({ token: null, valid: null }) },
  { name: "malformed", prepare: async () => ({ token: "short", valid: null }) },
  { name: "unknown well-formed", prepare: async () => ({ token: UNKNOWN_TOKEN, valid: null }) },
  { name: "recipient token", prepare: async (e) => ({ token: e.a.recipient, valid: "RECIPIENT" }) },
  { name: "author token", prepare: async (e) => ({ token: e.a.author, valid: "AUTHOR" }) },
  { name: "author token of a different route", prepare: async (e) => ({ token: e.b.author, valid: null }) },
  { name: "recipient token of a different route", prepare: async (e) => ({ token: e.b.recipient, valid: null }) },
  {
    name: "expired recipient token",
    prepare: async (e) => {
      const token = await rotate(e, new Date(START + 60_000).toISOString());
      e.advance(60_000);
      return { token, valid: null };
    },
  },
  {
    name: "recipient token rotated away",
    prepare: async (e) => {
      await rotate(e);
      return { token: e.a.recipient, valid: null };
    },
  },
  {
    name: "revoked route, author token",
    prepare: async (e) => {
      expect((await request(e.app).delete(`/api/routes/${e.a.routeId}`).set(bearer(e.a.author))).status).toBe(200);
      return { token: e.a.author, valid: null };
    },
  },
  {
    name: "revoked route, recipient token",
    prepare: async (e) => {
      expect((await request(e.app).delete(`/api/routes/${e.a.routeId}`).set(bearer(e.a.author))).status).toBe(200);
      return { token: e.a.recipient, valid: null };
    },
  },
];

function send(env: Env, ep: Endpoint, routeId: string, token: string | null, via: "header" | "query" = "header") {
  const url = via === "query" && token ? `${ep.url(routeId)}?token=${token}` : ep.url(routeId);
  let req = request(env.app)[ep.method](url);
  if (token && via === "header") req = req.set(bearer(token));
  return ep.body ? req.send(ep.body) : req;
}

function allowed(ep: Endpoint, valid: Kind): boolean {
  if (valid === null) return false;
  return ep.allows === "BOTH" || ep.allows === valid;
}

describe("authorization matrix: endpoint x credential", () => {
  const forbiddenBodies = new Set<string>();
  const forbiddenLengths = new Set<string>();

  for (const ep of ENDPOINTS) {
    describe(ep.name, () => {
      for (const cred of CREDENTIALS) {
        it(`${cred.name}`, async () => {
          const env = await setup();
          const { token, valid } = await cred.prepare(env);
          const before = rowCounts(env.raw);
          const logStart = env.logs.length;

          const res = await send(env, ep, env.a.routeId, token);

          if (allowed(ep, valid)) {
            expect(ep.okStatus, `status ${res.status}`).toContain(res.status);
            return;
          }
          expect(res.status).toBe(403);
          expect(res.body).toEqual({ error: { code: "FORBIDDEN", message: FORBIDDEN_MESSAGE } });
          forbiddenBodies.add(res.text);
          forbiddenLengths.add(String(res.headers["content-length"]));

          // Rejected requests write nothing.
          expect(rowCounts(env.raw)).toEqual(before);

          // No token in the response (body or headers) or in any log line produced by the request.
          const wire = res.text + JSON.stringify(res.headers);
          const lines = env.logs.slice(logStart).join("\n");
          for (const secret of [...env.known, ...(token ? [token] : [])]) {
            expect(wire).not.toContain(secret);
            expect(lines).not.toContain(secret);
          }
        });
      }
    });
  }

  it("every 403 in the matrix is byte-identical, whatever the cause", () => {
    expect(forbiddenBodies.size).toBe(1);
    expect(forbiddenLengths.size).toBe(1);
    expect([...forbiddenBodies][0]).toBe(JSON.stringify({ error: { code: "FORBIDDEN", message: FORBIDDEN_MESSAGE } }));
  });
});

describe("authorization: unknown route id", () => {
  it("answers exactly like a wrong-route token, on every endpoint, for every valid-looking credential", async () => {
    const env = await setup();
    const missing = uuid(9999);
    for (const ep of ENDPOINTS) {
      for (const token of [env.a.author, env.a.recipient, env.b.author, UNKNOWN_TOKEN]) {
        const res = await send(env, ep, missing, token);
        expect(res.status, `${ep.name}`).toBe(403);
        expect(res.text).toBe(JSON.stringify({ error: { code: "FORBIDDEN", message: FORBIDDEN_MESSAGE } }));
      }
    }
  });
});

describe("authorization: token transport", () => {
  it("accepts the token in the Authorization header, X-Capability-Token header and query string", async () => {
    const env = await setup();
    const get = ENDPOINTS.find((e) => e.name === "GET route") as Endpoint;
    const reports = ENDPOINTS.find((e) => e.name === "GET reports") as Endpoint;

    expect((await send(env, get, env.a.routeId, env.a.recipient, "header")).status).toBe(200);
    expect((await send(env, get, env.a.routeId, env.a.recipient, "query")).status).toBe(200);
    expect(
      (await request(env.app).get(get.url(env.a.routeId)).set("X-Capability-Token", env.a.recipient)).status,
    ).toBe(200);
    expect((await send(env, reports, env.a.routeId, env.a.author, "header")).status).toBe(200);
    expect((await send(env, reports, env.a.routeId, env.a.author, "query")).status).toBe(200);
  });

  it("applies the same checks to a query-string token, and never logs or echoes it", async () => {
    const env = await setup();
    const reports = ENDPOINTS.find((e) => e.name === "GET reports") as Endpoint;
    const get = ENDPOINTS.find((e) => e.name === "GET route") as Endpoint;

    const wrongType = await send(env, reports, env.a.routeId, env.a.recipient, "query");
    const wrongRoute = await send(env, get, env.a.routeId, env.b.recipient, "query");
    const unknown = await send(env, get, env.a.routeId, UNKNOWN_TOKEN, "query");
    for (const res of [wrongType, wrongRoute, unknown]) {
      expect(res.status).toBe(403);
      expect(res.text).toBe(JSON.stringify({ error: { code: "FORBIDDEN", message: FORBIDDEN_MESSAGE } }));
    }
    const everything = env.logs.join("\n") + wrongType.text + wrongRoute.text + unknown.text;
    for (const secret of [...env.known, UNKNOWN_TOKEN]) expect(everything).not.toContain(secret);
    // The request log still records that the requests happened, with the value redacted.
    expect(env.logs.some((l) => l.includes("token=[REDACTED]"))).toBe(true);
  });

  it("a malformed header credential is not silently replaced by a valid query token", async () => {
    const env = await setup();
    const get = ENDPOINTS.find((e) => e.name === "GET route") as Endpoint;
    const res = await request(env.app)
      .get(`${get.url(env.a.routeId)}?token=${env.a.recipient}`)
      .set("Authorization", "Bearer short");
    expect(res.status).toBe(403);
  });
});

describe("authorization: rejected mutations write nothing", () => {
  it("a recipient token cannot publish, rotate, revoke or update reports; the route stays readable", async () => {
    const env = await setup();
    const before = rowCounts(env.raw);
    for (const ep of ENDPOINTS.filter((e) => e.allows === "AUTHOR")) {
      expect((await send(env, ep, env.a.routeId, env.a.recipient)).status, ep.name).toBe(403);
    }
    expect(rowCounts(env.raw)).toEqual(before);
    expect((await send(env, ENDPOINTS.find((e) => e.name === "GET route") as Endpoint, env.a.routeId, env.a.recipient)).status).toBe(200);
    expect(env.logs.join("\n")).not.toContain(env.a.recipient);
  });

  it("an author token cannot submit a report", async () => {
    const env = await setup();
    const before = rowCounts(env.raw);
    const ep = ENDPOINTS.find((e) => e.name === "POST report") as Endpoint;
    expect((await send(env, ep, env.a.routeId, env.a.author)).status).toBe(403);
    expect(rowCounts(env.raw)).toEqual(before);
  });
});
