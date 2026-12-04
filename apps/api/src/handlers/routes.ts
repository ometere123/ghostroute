// Framework-agnostic route handlers: (db, input, auth, now, config) -> { status, body }.
// No Express imports, so they port to Cloudflare Workers + D1 unchanged.
//
// Decisions (see also the task 17 report):
// - `CreateRouteResponse.token` is the AUTHOR token; the RECIPIENT token only appears inside
//   `shareUrl`. Both are returned exactly once, in plaintext, and only their hashes are stored.
// - Idempotency: plaintext tokens cannot be returned twice, so a replayed request (same
//   Idempotency-Key, same body) gets 409 naming the route and version, never a second route and
//   never tokens. The same key with a different body gets 422.
// - Publishing a new version issues an additional RECIPIENT token (old share links keep working
//   and always serve the latest version) and echoes the AUTHOR token the caller presented.
// - 409 uses the CONFLICT code.
import {
  CreateRouteRequestSchema,
  CreateRouteResponseSchema,
  PublishVersionRequestSchema,
  PublishVersionResponseSchema,
  RevokeRouteResponseSchema,
  RotateTokenRequestSchema,
  RotateTokenResponseSchema,
  RouteSnapshotResponseSchema,
  RouteSnapshotSchema,
  evaluatePublishGate,
  type Checkpoint,
  type ClarificationQuestion,
  type PublishGateResult,
  type Route,
} from "@ghostroute/core";
import type { Database } from "../db/database";
import {
  buildInsertIdempotencyStatement,
  buildInsertPublishIdempotencyStatement,
  findIdempotencyKey,
} from "../db/idempotency";
import { buildSyncPendingReportsStatement, supersedeOpenReports } from "../db/reports";
import {
  RevisionConflictError,
  createPublishedRoute,
  getCurrentRouteVersion,
  buildRevokeRouteStatement,
  getRoute,
  publishRouteVersion,
  type RouteRow,
  type RouteVersionRow,
} from "../db/routes";
import {
  buildInsertTokenForVersionStatement,
  buildInsertTokenStatement,
  buildRevokeAllTokensStatement,
  rotateToken,
} from "../db/tokens";
import { buildShareUrl, generateCapabilityToken, hashToken } from "../services/token.service";
import { errorResult, toFieldErrors, type HandlerResult } from "./http";

export interface HandlerAuth {
  tokenId: string;
  routeId: string;
  type: "AUTHOR" | "RECIPIENT";
}

export interface HandlerConfig {
  /** Origin of the web app, used to build share URLs. */
  webOrigin: string;
}

const FORBIDDEN_MESSAGE = "This link or token is not valid.";
const IDEMPOTENCY_KEY_FORMAT = /^[A-Za-z0-9._~-]{8,128}$/;

/** What is stored in `route_versions.payload`. Immutable once inserted. */
interface VersionPayload {
  name: string;
  checkpoints: Checkpoint[];
}

function forbidden(): HandlerResult {
  return errorResult(403, "FORBIDDEN", FORBIDDEN_MESSAGE);
}

function conflict(message: string, fields?: { field: string; message: string }[]): HandlerResult {
  return errorResult(409, "CONFLICT", message, fields);
}

function parsePayload(payload: string): VersionPayload {
  return JSON.parse(payload) as VersionPayload;
}

/** Rebuild the traveler-facing snapshot from stored rows. Validated with the core schema. */
export function buildRouteSnapshot(route: RouteRow, version: RouteVersionRow): Route | null {
  const payload = parsePayload(version.payload);
  const parsed = RouteSnapshotSchema.safeParse({
    id: route.id,
    name: payload.name,
    checkpoints: payload.checkpoints,
    version: version.version_number,
    status: route.status,
    createdAt: route.created_at,
    updatedAt: route.updated_at,
  });
  return parsed.success ? parsed.data : null;
}

/** Server-side publish gate on a checkpoint list. Returns a 422 result when it fails. */
function checkGate(checkpoints: Checkpoint[], questions: ClarificationQuestion[] = []): HandlerResult | null {
  const gate: PublishGateResult = evaluatePublishGate({
    checkpoints,
    landmarks: [],
    clarificationQuestions: questions,
  });
  if (gate.canPublish) return null;
  return errorResult(
    422,
    "VALIDATION_ERROR",
    `${gate.summary} Blocking: ${gate.blockingCategories.join(", ")}.`,
    gate.issues.map((i) => ({
      field: i.checkpointIndex === null ? "checkpoints" : `checkpoints.${i.checkpointIndex}`,
      message: `${i.category}: ${i.message}`,
    })),
  );
}

function checkIdempotencyKey(key: string | null | undefined): HandlerResult | null {
  if (key === null || key === undefined) return null;
  if (IDEMPOTENCY_KEY_FORMAT.test(key)) return null;
  return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [
    { field: "Idempotency-Key", message: "Must be 8 to 128 characters: letters, digits, '.', '_', '~' or '-'." },
  ]);
}

/** Accepts `3`, `"3"` and `W/"3"`. Returns undefined when absent, null when malformed. */
function parseIfMatch(header: string | null | undefined): number | undefined | null {
  if (header === null || header === undefined) return undefined;
  const m = /^(?:W\/)?"?(\d{1,15})"?$/.exec(header.trim());
  return m?.[1] ? Number(m[1]) : null;
}

function newId(): string {
  return crypto.randomUUID();
}

export interface CreateRouteInput {
  body: unknown;
  idempotencyKey?: string | null;
}

/**
 * POST /api/routes. Pipeline: validate request, re-check the publish gate, persist atomically,
 * validate response. No authorization (anyone may create; the author token is minted here).
 */
export async function handleCreateRoute(
  db: Database,
  input: CreateRouteInput,
  _auth: HandlerAuth | null,
  now: Date,
  config: HandlerConfig,
): Promise<HandlerResult> {
  const parsed = CreateRouteRequestSchema.safeParse(input.body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  const badKey = checkIdempotencyKey(input.idempotencyKey);
  if (badKey) return badKey;

  const blocked = checkGate(parsed.data.checkpoints, parsed.data.clarificationQuestions);
  if (blocked) return blocked;

  const scope = "CREATE";
  const keyHash = input.idempotencyKey ? await hashToken(input.idempotencyKey) : null;
  const requestHash = await hashToken(JSON.stringify(parsed.data));
  if (keyHash) {
    const replay = await replayResult(db, scope, keyHash, requestHash);
    if (replay) return replay;
  }

  const nowIso = now.toISOString();
  const routeId = newId();
  const versionId = newId();
  const authorToken = generateCapabilityToken();
  const recipientToken = generateCapabilityToken();
  const payload: VersionPayload = { name: parsed.data.name, checkpoints: parsed.data.checkpoints };

  const authorHash = await hashToken(authorToken);
  const extra = [
    buildInsertTokenStatement(db, {
      id: newId(),
      routeId,
      tokenHash: authorHash,
      capabilityType: "AUTHOR",
      now: nowIso,
    }),
    buildInsertTokenStatement(db, {
      id: newId(),
      routeId,
      tokenHash: await hashToken(recipientToken),
      capabilityType: "RECIPIENT",
      now: nowIso,
    }),
  ];
  if (keyHash) {
    extra.push(
      buildInsertIdempotencyStatement(db, {
        keyHash,
        routeId,
        scope,
        requestHash,
        statusCode: 201,
        responseBody: JSON.stringify({ routeId, version: 1 }),
        now: nowIso,
      }),
    );
  }
  try {
    await createPublishedRoute(db, {
      routeId,
      versionId,
      authorTokenHash: authorHash,
      payload: JSON.stringify(payload),
      now: nowIso,
      extraStatements: extra,
    });
  } catch (err) {
    // A concurrent request with the same key can win the unique (scope, key) index.
    if (keyHash) {
      const replay = await replayResult(db, scope, keyHash, requestHash);
      if (replay) return replay;
    }
    throw err;
  }

  const out = CreateRouteResponseSchema.safeParse({
    routeId,
    version: 1,
    token: authorToken,
    shareUrl: buildShareUrl(config.webOrigin, routeId, recipientToken),
  });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 201, body: out.data, headers: { ETag: '"1"' } };
}

async function replayResult(
  db: Database,
  scope: string,
  keyHash: string,
  requestHash: string,
): Promise<HandlerResult | null> {
  const row = await findIdempotencyKey(db, scope, keyHash);
  if (!row) return null;
  if (row.request_hash !== requestHash) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [
      { field: "Idempotency-Key", message: "This key was already used with a different request." },
    ]);
  }
  const prior = JSON.parse(row.response_body) as { routeId: string; version: number };
  return conflict(
    `This request was already completed (route ${prior.routeId}, version ${prior.version}). ` +
      "Access tokens are shown only once and cannot be shown again.",
    [{ field: "routeId", message: prior.routeId }],
  );
}

export interface PublishRouteInput {
  routeId: string;
  body: unknown;
  /** The AUTHOR token the caller presented. Echoed in the response (it is not newly disclosed). */
  authorToken: string | null;
  idempotencyKey?: string | null;
  /** Raw If-Match header: the route revision the client last saw. */
  ifMatch?: string | null;
}

/**
 * POST /api/routes/:routeId/publish. Pipeline: validate request, authorize (AUTHOR token for this
 * route), re-check the publish gate, publish atomically, validate response.
 */
export async function handlePublishRoute(
  db: Database,
  input: PublishRouteInput,
  auth: HandlerAuth | null,
  now: Date,
  config: HandlerConfig,
): Promise<HandlerResult> {
  const parsed = PublishVersionRequestSchema.safeParse(input.body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  const badKey = checkIdempotencyKey(input.idempotencyKey);
  if (badKey) return badKey;
  const expectedRevision = parseIfMatch(input.ifMatch);
  if (expectedRevision === null) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [
      { field: "If-Match", message: "Must be a route revision number." },
    ]);
  }

  // Same 403 for every failure cause, including a route that does not exist.
  if (!auth || auth.type !== "AUTHOR" || auth.routeId !== input.routeId || !input.authorToken) return forbidden();
  const route = await getRoute(db, input.routeId);
  if (!route || route.status === "REVOKED") return forbidden();

  const blocked = checkGate(parsed.data.checkpoints, parsed.data.clarificationQuestions);
  if (blocked) return blocked;

  const scope = `PUBLISH:${input.routeId}`;
  const keyHash = input.idempotencyKey ? await hashToken(input.idempotencyKey) : null;
  const requestHash = await hashToken(JSON.stringify(parsed.data));
  if (keyHash) {
    const replay = await replayResult(db, scope, keyHash, requestHash);
    if (replay) return replay;
  }
  if (expectedRevision !== undefined && route.revision !== expectedRevision) {
    return revisionConflict(route.revision);
  }

  const current = await getCurrentRouteVersion(db, input.routeId);
  if (!current) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  const payload: VersionPayload = { name: parsePayload(current.payload).name, checkpoints: parsed.data.checkpoints };

  const nowIso = now.toISOString();
  const versionId = newId();
  const recipientToken = generateCapabilityToken();
  const extra = [
    buildInsertTokenForVersionStatement(
      db,
      {
        id: newId(),
        routeId: input.routeId,
        tokenHash: await hashToken(recipientToken),
        capabilityType: "RECIPIENT",
        now: nowIso,
      },
      versionId,
    ),
  ];
  if (keyHash) {
    extra.push(
      buildInsertPublishIdempotencyStatement(
        db,
        { keyHash, scope, requestHash, statusCode: 200, now: nowIso },
        versionId,
      ),
    );
  }

  let inserted: RouteVersionRow;
  try {
    inserted = await publishRouteVersion(db, {
      routeId: input.routeId,
      versionId,
      payload: JSON.stringify(payload),
      now: nowIso,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      extraStatements: extra,
    });
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      const latest = await getRoute(db, input.routeId);
      return revisionConflict(latest?.revision);
    }
    if (keyHash) {
      const replay = await replayResult(db, scope, keyHash, requestHash);
      if (replay) return replay;
    }
    throw err;
  }
  // Requirement 14.4: open reports of earlier versions become SUPERSEDED. Idempotent update.
  await supersedeOpenReports(db, input.routeId, inserted.version_number, nowIso);
  // Requirement 13.4: the pending-reports flag counts OPEN reports, so refresh it after superseding.
  await buildSyncPendingReportsStatement(db, input.routeId).run();

  const out = PublishVersionResponseSchema.safeParse({
    version: inserted.version_number,
    token: input.authorToken,
    shareUrl: buildShareUrl(config.webOrigin, input.routeId, recipientToken),
  });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  const after = await getRoute(db, input.routeId);
  return {
    status: 200,
    body: out.data,
    ...(after ? { headers: { ETag: `"${after.revision}"` } } : {}),
  };
}

function revisionConflict(currentRevision: number | undefined): HandlerResult {
  return {
    ...conflict("This route was changed by someone else. Reload it and try again."),
    ...(currentRevision !== undefined ? { headers: { ETag: `"${currentRevision}"` } } : {}),
  };
}

export interface GetRouteInput {
  routeId: string;
}

/**
 * GET /api/routes/:routeId (token in header or `?token=`). Authorization (AUTHOR or RECIPIENT token
 * for this route, not expired, not revoked) happens before this handler. A revoked route, a missing
 * route and a token for another route all give the same 403.
 */
export async function handleGetRoute(
  db: Database,
  input: GetRouteInput,
  auth: HandlerAuth | null,
  _now: Date,
): Promise<HandlerResult> {
  if (!auth || auth.routeId !== input.routeId) return forbidden();
  const route = await getRoute(db, input.routeId);
  if (!route || route.status === "REVOKED") return forbidden();
  const version = await getCurrentRouteVersion(db, input.routeId);
  if (!version) return forbidden();
  const snapshot = buildRouteSnapshot(route, version);
  const out = snapshot
    ? RouteSnapshotResponseSchema.safeParse({ route: snapshot, revision: route.revision })
    : null;
  if (!out?.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data, headers: { ETag: `"${route.revision}"`, "Cache-Control": "no-store" } };
}

export interface RevokeRouteInput {
  routeId: string;
}

/** DELETE /api/routes/:routeId. Marks the route REVOKED and revokes every token in one batch. */
export async function handleRevokeRoute(
  db: Database,
  input: RevokeRouteInput,
  auth: HandlerAuth | null,
  now: Date,
): Promise<HandlerResult> {
  if (!auth || auth.type !== "AUTHOR" || auth.routeId !== input.routeId) return forbidden();
  const route = await getRoute(db, input.routeId);
  if (!route || route.status === "REVOKED") return forbidden();
  const nowIso = now.toISOString();
  await db.batch([
    buildRevokeRouteStatement(db, input.routeId, nowIso),
    buildRevokeAllTokensStatement(db, input.routeId, nowIso),
  ]);
  const out = RevokeRouteResponseSchema.safeParse({ routeId: input.routeId, status: "REVOKED" });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data };
}

export interface RotateTokenInput {
  routeId: string;
  body: unknown;
}

/**
 * POST /api/routes/:routeId/tokens/rotate. Replaces the RECIPIENT token: every earlier RECIPIENT
 * token stops working in the same batch. The AUTHOR token is untouched. The new plaintext token is
 * returned once, inside `shareUrl`.
 */
export async function handleRotateRecipientToken(
  db: Database,
  input: RotateTokenInput,
  auth: HandlerAuth | null,
  now: Date,
  config: HandlerConfig,
): Promise<HandlerResult> {
  const parsed = RotateTokenRequestSchema.safeParse(input.body ?? {});
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  if (!auth || auth.type !== "AUTHOR" || auth.routeId !== input.routeId) return forbidden();
  const route = await getRoute(db, input.routeId);
  if (!route || route.status === "REVOKED") return forbidden();
  const expiresAt = parsed.data.expiresAt ?? null;
  if (expiresAt !== null && Date.parse(expiresAt) <= now.getTime()) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [
      { field: "expiresAt", message: "Must be in the future." },
    ]);
  }
  const token = generateCapabilityToken();
  await rotateToken(db, {
    id: newId(),
    routeId: input.routeId,
    tokenHash: await hashToken(token),
    capabilityType: "RECIPIENT",
    expiresAt,
    now: now.toISOString(),
  });
  const out = RotateTokenResponseSchema.safeParse({ shareUrl: buildShareUrl(config.webOrigin, input.routeId, token) });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data };
}
