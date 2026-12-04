// Hono routing for the GhostRoute API on Workers. Every endpoint maps to the same framework-agnostic
// handlers Express uses (apps/api/src/handlers). Pipeline per endpoint, as in Express:
// rate limit, validate body, authorize capability, handler, send.
import {
  CreateReportRequestSchema,
  CreateRouteRequestSchema,
  PublishVersionRequestSchema,
  UpdateReportRequestSchema,
} from "@ghostroute/core";
import { Hono, type Context } from "hono";
import type { ZodTypeAny } from "zod";
import type { Database } from "../../api/src/db/database";
import { handleAiStatus, handleCompile } from "../../api/src/handlers/compile";
import {
  geoQueryToBody,
  handleGeoAutocomplete,
  handleGeoReverse,
  handleGeoRoute,
  handleGeoStatus,
  type GeoDeps,
} from "../../api/src/handlers/geo";
import { errorResult, toFieldErrors, type HandlerResult } from "../../api/src/handlers/http";
import {
  handleCreateReport,
  handleListReports,
  handleUpdateReport,
  type ReportDeps,
} from "../../api/src/handlers/reports";
import {
  handleCreateRoute,
  handleGetRoute,
  handlePublishRoute,
  handleRevokeRoute,
  handleRotateRecipientToken,
  type HandlerAuth,
  type HandlerConfig,
} from "../../api/src/handlers/routes";
import { createLogger, redactString, type Logger } from "../../api/src/logger";
import {
  FORBIDDEN_MESSAGE,
  authorizeCapability,
  extractTokenFromSources,
  type CapabilityType,
} from "../../api/src/middleware/capability";
import type { LimiterName } from "../../api/src/middleware/rateLimitConfig";
import { hashToken } from "../../api/src/services/token.service";
import { DEFAULT_BODY_LIMIT_BYTES, readJsonBody } from "./body";
import { createHealthHandler } from "./health";
import type { WorkerLimiters } from "./rateLimit";
import { corsHeaders, createOriginMatcher, securityHeaders } from "./security";

export interface WorkerAppOptions {
  db: Database;
  limiters: WorkerLimiters;
  /** Origin of the web app, used to build share URLs. */
  webOrigin?: string | undefined;
  /** Comma-separated CORS allow-list (see createOriginMatcher). No wildcard origin is ever sent. */
  allowedOrigins?: string | undefined;
  bodyLimitBytes?: number | undefined;
  logger?: Logger | undefined;
  /** Clock for token expiry and timestamps. Injectable for tests. */
  now?: (() => Date) | undefined;
  notifyAuthor?: ReportDeps["notifyAuthor"];
  /** Env vars and secrets (strings only) for the AI compile path, e.g. OPENAI_API_KEY. */
  aiEnv?: Record<string, string | undefined> | undefined;
  /** Env for the Geo_Proxy: GEOAPIFY_API_KEY (secret) and GEO_DAILY_CAP*. Never logged or returned. */
  geoEnv?: Record<string, string | undefined> | undefined;
  /** Injectable fetch for the Geoapify client (tests). */
  geoFetch?: typeof fetch | undefined;
}

export interface WorkerApp {
  fetch(request: Request): Promise<Response>;
}

type Vars = { body: unknown; clientKey: string };
type Ctx = Context<{ Variables: Vars }>;

const JSON_TYPE = "application/json; charset=utf-8";

function toResponse(r: HandlerResult): Response {
  const headers = new Headers({ "Content-Type": JSON_TYPE });
  if (r.headers) for (const [k, v] of Object.entries(r.headers)) headers.set(k, v);
  return new Response(JSON.stringify(r.body), { status: r.status, headers });
}

export function createWorkerApp(options: WorkerAppOptions): WorkerApp {
  const { db, limiters } = options;
  const logger = options.logger ?? createLogger();
  const now = options.now ?? (() => new Date());
  const config: HandlerConfig = { webOrigin: options.webOrigin ?? "http://localhost:5173" };
  const bodyLimit = options.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES;
  const isAllowedOrigin = createOriginMatcher(options.allowedOrigins ?? options.webOrigin);
  const reportDeps: ReportDeps = {
    notifyAuthor:
      options.notifyAuthor ??
      ((e) => {
        // No tokens or URLs here. A real channel (email, push) plugs in later.
        logger.info(`Author notification route=${e.routeId} report=${e.reportId} count=${e.occurrenceCount}`);
      }),
  };

  const send = (c: Ctx, r: HandlerResult, schemaName: string): Response => {
    if (r.status === 500) {
      logger.error(`Response schema mismatch route=${c.req.method} ${new URL(c.req.url).pathname} schema=${schemaName}`);
    }
    return toResponse(r);
  };

  const tooManyRequests = (retryAfterSeconds: number): Response => {
    const res = toResponse(errorResult(429, "RATE_LIMITED", "Too many requests. Please wait and try again."));
    res.headers.set("Retry-After", String(retryAfterSeconds));
    return res;
  };

  /** Returns a 429 response when the limiter says no. A limiter outage fails open and is logged. */
  const limited = async (c: Ctx, name: LimiterName): Promise<Response | null> => {
    try {
      const decision = await limiters[name].check(c.get("clientKey"));
      return decision.allowed ? null : tooManyRequests(decision.retryAfterSeconds ?? 60);
    } catch {
      logger.error(`Rate limiter unavailable limiter=${name}`);
      return null;
    }
  };

  /** Step 1: parse the body with Zod before any business logic. */
  const validated = (c: Ctx, schema: ZodTypeAny): { data: unknown } | { response: Response } => {
    const result = schema.safeParse(c.get("body"));
    if (!result.success) {
      return { response: toResponse(errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(result.error))) };
    }
    return { data: result.data as unknown };
  };

  /** Step 2: capability check. Every failure is the same 403. */
  const authorize = async (
    c: Ctx,
    allow: readonly CapabilityType[],
    routeId: string | undefined,
  ): Promise<{ auth: HandlerAuth; token: string } | { response: Response }> => {
    const queryTokens = new URL(c.req.url).searchParams.getAll("token");
    const token = extractTokenFromSources({
      authorization: c.req.header("authorization"),
      capabilityHeader: c.req.header("x-capability-token"),
      queryToken: queryTokens.length === 1 ? queryTokens[0] : undefined,
    });
    const capability = await authorizeCapability(db, token, {
      allow,
      routeIdRequired: routeId !== undefined,
      expectedRouteId: routeId,
      now: now(),
    });
    if (!capability || !token) {
      return { response: toResponse(errorResult(403, "FORBIDDEN", FORBIDDEN_MESSAGE)) };
    }
    return { auth: capability, token };
  };

  const app = new Hono<{ Variables: Vars }>({ strict: false });

  // General per-IP limiter, then JSON body parsing (413 / 422), as in Express.
  app.use("/api/*", async (c, next) => {
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    c.set("clientKey", (await hashToken(ip)).slice(0, 32));
    const blocked = await limited(c, "general");
    if (blocked) return blocked;
    const parsed = await readJsonBody(c.req.raw, bodyLimit);
    if (!parsed.ok) {
      return toResponse(errorResult(parsed.status, "VALIDATION_ERROR", parsed.message));
    }
    c.set("body", parsed.body);
    await next();
    return undefined;
  });

  app.get("/api/health", createHealthHandler(db));

  app.post("/api/compile", async (c) => {
    const blocked = await limited(c, "compile");
    if (blocked) return blocked;
    const ipHash = await hashToken(`ip\u0000${c.req.header("cf-connecting-ip") ?? "unknown"}`);
    const r = await handleCompile(c.get("body"), { db, env: options.aiEnv ?? {}, ipHash });
    return send(c, r, "CompileResponseSchema");
  });

  const geoDeps = async (c: Ctx): Promise<GeoDeps> => ({
    db,
    env: options.geoEnv ?? {},
    now: now(),
    ipHash: await hashToken(`ip\u0000${c.req.header("cf-connecting-ip") ?? "unknown"}`),
    deviceId: c.req.header("x-ghostroute-device") ?? null,
    logger,
    ...(options.geoFetch ? { fetchImpl: options.geoFetch } : {}),
  });
  const geoQuery = (c: Ctx): Record<string, string | string[] | undefined> => {
    const q: Record<string, string | string[] | undefined> = {};
    for (const k of new Set(new URL(c.req.url).searchParams.keys())) {
      const all = new URL(c.req.url).searchParams.getAll(k);
      q[k] = all.length === 1 ? all[0] : all;
    }
    return q;
  };
  app.get("/api/geo/status", async (c) => send(c, await handleGeoStatus(await geoDeps(c)), "GeoStatusResponseSchema"));
  app.get("/api/geo/autocomplete", async (c) => {
    const blocked = await limited(c, "geo");
    if (blocked) return blocked;
    return send(c, await handleGeoAutocomplete(geoQueryToBody(geoQuery(c)), await geoDeps(c)), "GeoAutocompleteResponseSchema");
  });
  app.get("/api/geo/reverse", async (c) => {
    const blocked = await limited(c, "geo");
    if (blocked) return blocked;
    return send(c, await handleGeoReverse(geoQueryToBody(geoQuery(c)), await geoDeps(c)), "GeoReverseResponseSchema");
  });
  // The web client sends JSON bodies (POST); GET with query params is kept for parity and the smoke script.
  app.post("/api/geo/autocomplete", async (c) => {
    const blocked = await limited(c, "geo");
    if (blocked) return blocked;
    return send(c, await handleGeoAutocomplete(c.get("body"), await geoDeps(c)), "GeoAutocompleteResponseSchema");
  });
  app.post("/api/geo/reverse", async (c) => {
    const blocked = await limited(c, "geo");
    if (blocked) return blocked;
    return send(c, await handleGeoReverse(c.get("body"), await geoDeps(c)), "GeoReverseResponseSchema");
  });
  app.post("/api/geo/route", async (c) => {
    const blocked = await limited(c, "geo");
    if (blocked) return blocked;
    return send(c, await handleGeoRoute(c.get("body"), await geoDeps(c)), "GeoRouteResponseSchema");
  });

  app.get("/api/ai/status", async (c) => {
    const r = await handleAiStatus({ db, env: options.aiEnv ?? {} });
    return send(c, r, "AiStatusResponseSchema");
  });
  app.post("/api/routes", async (c) => {
    const blocked = await limited(c, "createRoute");
    if (blocked) return blocked;
    const v = validated(c, CreateRouteRequestSchema);
    if ("response" in v) return v.response;
    const r = await handleCreateRoute(
      db,
      { body: v.data, idempotencyKey: c.req.header("idempotency-key") ?? null },
      null,
      now(),
      config,
    );
    return send(c, r, "CreateRouteResponseSchema");
  });

  const publish = async (c: Ctx): Promise<Response> => {
    const v = validated(c, PublishVersionRequestSchema);
    if ("response" in v) return v.response;
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR"], routeId);
    if ("response" in a) return a.response;
    const r = await handlePublishRoute(
      db,
      {
        routeId: String(routeId),
        body: v.data,
        authorToken: a.token,
        idempotencyKey: c.req.header("idempotency-key") ?? null,
        ifMatch: c.req.header("if-match") ?? null,
      },
      a.auth,
      now(),
      config,
    );
    return send(c, r, "PublishVersionResponseSchema");
  };
  app.post("/api/routes/:routeId/publish", publish);
  app.post("/api/routes/:routeId/versions", publish);

  app.get("/api/routes/:routeId", async (c) => {
    const blocked = await limited(c, "tokenBearing");
    if (blocked) return blocked;
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR", "RECIPIENT"], routeId);
    if ("response" in a) return a.response;
    return send(c, await handleGetRoute(db, { routeId }, a.auth, now()), "RouteSnapshotResponseSchema");
  });

  app.delete("/api/routes/:routeId", async (c) => {
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR"], routeId);
    if ("response" in a) return a.response;
    return send(c, await handleRevokeRoute(db, { routeId }, a.auth, now()), "RevokeRouteResponseSchema");
  });

  app.post("/api/routes/:routeId/tokens/rotate", async (c) => {
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR"], routeId);
    if ("response" in a) return a.response;
    const r = await handleRotateRecipientToken(db, { routeId, body: c.get("body") }, a.auth, now(), config);
    return send(c, r, "RotateTokenResponseSchema");
  });

  app.post("/api/routes/:routeId/reports", async (c) => {
    const blocked = await limited(c, "reports");
    if (blocked) return blocked;
    const v = validated(c, CreateReportRequestSchema);
    if ("response" in v) return v.response;
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["RECIPIENT"], routeId);
    if ("response" in a) return a.response;
    const versionHeader = c.req.header("x-route-version") ?? null;
    const r = await handleCreateReport(
      db,
      {
        routeId,
        body: v.data,
        idempotencyKey: c.req.header("idempotency-key") ?? null,
        routeVersion: versionHeader === null ? null : /^\d{1,9}$/.test(versionHeader) ? Number(versionHeader) : 0,
      },
      a.auth,
      now(),
      reportDeps,
    );
    return send(c, r, "CreateReportResponseSchema");
  });

  app.get("/api/routes/:routeId/reports", async (c) => {
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR"], routeId);
    if ("response" in a) return a.response;
    return send(c, await handleListReports(db, { routeId }, a.auth), "ReportsResponseSchema");
  });

  app.patch("/api/routes/:routeId/reports/:reportId", async (c) => {
    const v = validated(c, UpdateReportRequestSchema);
    if ("response" in v) return v.response;
    const routeId = c.req.param("routeId");
    const a = await authorize(c, ["AUTHOR"], routeId);
    if ("response" in a) return a.response;
    const r = await handleUpdateReport(db, { routeId, reportId: String(c.req.param("reportId")), body: v.data }, a.auth, now());
    return send(c, r, "UpdateReportResponseSchema");
  });

  app.notFound(() => toResponse(errorResult(404, "NOT_FOUND", "Not found.")));

  app.onError((err, c) => {
    const name = err instanceof Error ? err.name : "unknown";
    logger.error(`Unhandled error route=${c.req.method} ${new URL(c.req.url).pathname} type=${name}`);
    return toResponse(errorResult(500, "INTERNAL_ERROR", "Internal server error."));
  });

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const origin = request.headers.get("origin");
      const https = url.protocol === "https:";

      let response: Response;
      let preflight = false;
      if (request.method === "OPTIONS") {
        preflight = true;
        response = new Response(null, { status: 204 });
      } else {
        response = await app.fetch(request);
      }
      // Rebuild so headers are mutable whatever produced the response.
      const out = new Response(response.body, response);
      for (const [k, v] of securityHeaders(https)) out.headers.set(k, v);
      for (const [k, v] of corsHeaders(origin, isAllowedOrigin, preflight)) out.headers.append(k, v);
      // Geo queries carry search text and coordinates: log the path only.
      const logged = url.pathname.startsWith("/api/geo/") ? url.pathname : url.pathname + url.search;
      logger.info(`${request.method} ${redactString(logged)} ${out.status}`);
      return out;
    },
  };
}

