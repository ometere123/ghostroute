// Zod schemas: the single source of truth for every shared shape (Requirements 19.2-19.4).
// Pure declarations only. No I/O.
import { z } from "zod";
import { MAX_GEOMETRY_POINTS } from "../geo/provider";

// ---------------------------------------------------------------------------
// Limits (cap field lengths at the schema boundary)
// ---------------------------------------------------------------------------
export const MAX_DIRECTION_TEXT_LENGTH = 10_000;
export const MIN_DIRECTION_TEXT_LENGTH = 10;
export const MIN_FREE_TEXT_ANSWER_LENGTH = 3;
export const MAX_NAME_LENGTH = 200;
export const MAX_INSTRUCTION_LENGTH = 2_000;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_NOTE_LENGTH = 1_000;
export const MAX_CHECKPOINTS = 100;
export const MAX_CUES_PER_CHECKPOINT = 20;
/** 32 random bytes as base64url is exactly 43 characters. */
export const CAPABILITY_TOKEN_LENGTH = 43;

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------
const IdSchema = z.string().uuid();
const IsoDateTimeSchema = z.string().datetime();
const VersionSchema = z.number().int().positive();

export const CapabilityTokenStringSchema = z
  .string()
  .length(CAPABILITY_TOKEN_LENGTH)
  .regex(/^[A-Za-z0-9_-]+$/);

// ---------------------------------------------------------------------------
// Route graph
// ---------------------------------------------------------------------------
/**
 * Where a geographic fact came from (geo-discovery). Optional everywhere it is used, so data saved
 * before this field existed still parses. `unresolved` and `ai-extracted` never count as confirmed.
 */
export const ProvenanceSchema = z.enum(["provider", "user-confirmed", "ai-extracted", "unresolved"]);

export const LandmarkCueSchema = z.object({
  id: IdSchema,
  description: z.string().min(1).max(MAX_DESCRIPTION_LENGTH),
  provenance: ProvenanceSchema.optional(),
});

/** Largest accepted anchor accuracy radius in metres. */
export const MAX_ANCHOR_ACCURACY_M = 10_000;

/**
 * Optional real-world position of a checkpoint (Requirement 21). Only an
 * author sets it; the compiler never does. The first checkpoint is the start
 * and the last is the destination, so no separate fields exist for them.
 */
export const GeographicAnchorSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().positive().max(MAX_ANCHOR_ACCURACY_M),
  capturedAt: IsoDateTimeSchema,
  source: z.enum(["device", "manual", "map-pin", "provider"]),
  provenance: ProvenanceSchema.optional(),
});

export const CoordinateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/**
 * Route geometry a route author saved from the geo provider (geo-discovery).
 *
 * Provenance wording: this is author-saved provider data. The server checks only its shape, the
 * point cap and staleness against the submitted anchors. It is not signed and not verified by
 * GhostRoute or by the provider. UI must say "Route path from Geoapify, saved by the route
 * author" and never "verified" or "Geoapify-verified".
 */
export const RoutedPathSchema = z.object({
  mode: z.enum(["walk", "drive"]),
  distanceM: z.number().nonnegative(),
  durationS: z.number().nonnegative(),
  geometry: z.array(CoordinateSchema).min(2).max(MAX_GEOMETRY_POINTS),
  /** Hash of the anchored checkpoint coordinates and order this geometry was computed for. */
  computedFor: z.string().min(1).max(128),
  /** The data came from this provider. */
  provider: z.literal("geoapify"),
  /** Who saved it into the route. Always the route author, never the server or the provider. */
  savedBy: z.literal("author"),
  attribution: z.string().min(1).max(200),
  computedAt: IsoDateTimeSchema,
});

export const CheckpointSchema = z.object({
  id: IdSchema,
  instruction: z.string().min(1).max(MAX_INSTRUCTION_LENGTH),
  landmarkCues: z.array(LandmarkCueSchema).min(1).max(MAX_CUES_PER_CHECKPOINT),
  recoveryInstructions: z.string().max(MAX_INSTRUCTION_LENGTH).optional(),
  anchor: GeographicAnchorSchema.optional(),
});

export const RouteStatusSchema = z.enum(["DRAFT", "PUBLISHED", "REVOKED"]);

export const RouteSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(MAX_NAME_LENGTH),
  checkpoints: z.array(CheckpointSchema).min(2).max(MAX_CHECKPOINTS),
  version: VersionSchema,
  status: RouteStatusSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  /** Additive. Absent on routes saved before geo-discovery. */
  routedPath: RoutedPathSchema.optional(),
});

/** A route snapshot as returned to a traveler (full route graph plus metadata). */
export const RouteSnapshotSchema = RouteSchema;

// ---------------------------------------------------------------------------
// Compiler output (Route Draft)
// ---------------------------------------------------------------------------
export const ConfidenceSchema = z.enum(["High", "Medium", "Low"]);

export const CandidateLandmarkSchema = z.object({
  id: IdSchema,
  description: z.string().min(1).max(MAX_DESCRIPTION_LENGTH),
  confidence: ConfidenceSchema,
});

/** A checkpoint in a draft. Unlike Checkpoint, it may be incomplete until the author resolves it. */
export const CheckpointCandidateSchema = z.object({
  id: IdSchema,
  instruction: z.string().max(MAX_INSTRUCTION_LENGTH),
  landmarkCues: z.array(LandmarkCueSchema).max(MAX_CUES_PER_CHECKPOINT),
  recoveryInstructions: z.string().max(MAX_INSTRUCTION_LENGTH).optional(),
  anchor: GeographicAnchorSchema.optional(),
});

export const AmbiguityTypeSchema = z.enum([
  "LowConfidence",
  "DuplicateDescription",
  "Gap",
  "Contradiction",
  "UnsupportedInstruction",
]);

/** Why the compiler raised the ambiguity. Several reasons can share one type. */
export const AmbiguityReasonSchema = z.enum([
  "LOW_CONFIDENCE",
  "DUPLICATE",
  "MISSING_START",
  "MISSING_DESTINATION",
  "MISSING_DIRECTION",
  "MISSING_TRANSITION",
  "CONTRADICTORY_ACTIONS",
  "CONFLICTING_TURN",
  "CONFLICTING_SIDE",
  "CONFLICTING_ORDER",
  "VAGUE_PHRASE",
  "NO_INSTRUCTION",
  "UNIDENTIFIED_TARGET",
  "TOO_LONG",
]);

/**
 * Something in the author's directions that the compiler cannot settle on its
 * own. Every ambiguity must end up as a Clarification Question (Property 4).
 */
export const AmbiguitySchema = z.object({
  id: IdSchema,
  type: AmbiguityTypeSchema,
  reason: AmbiguityReasonSchema,
  targetType: z.enum(["CHECKPOINT", "LANDMARK"]),
  targetId: IdSchema,
  /** Other checkpoints or landmarks involved (the conflicting or duplicate ones). */
  relatedIds: z.array(IdSchema),
  /** The author's own words that triggered the ambiguity. Never compiler-invented text. */
  excerpts: z.array(z.string().min(1).max(MAX_INSTRUCTION_LENGTH)).min(1),
});

export const ClarificationQuestionSchema = z.object({
  id: IdSchema,
  text: z.string().min(1).max(MAX_INSTRUCTION_LENGTH),
  targetType: z.enum(["CHECKPOINT", "LANDMARK"]),
  targetId: IdSchema,
  /** The ambiguity this question was generated for. */
  ambiguityId: IdSchema.optional(),
  status: z.enum(["UNRESOLVED", "RESOLVED"]),
  answer: z.string().max(MAX_INSTRUCTION_LENGTH).optional(),
  proposedAnswers: z.array(z.string().max(MAX_DESCRIPTION_LENGTH)).optional(),
});

export const RouteDraftSchema = z.object({
  checkpoints: z.array(CheckpointCandidateSchema),
  landmarks: z.array(CandidateLandmarkSchema),
  clarificationQuestions: z.array(ClarificationQuestionSchema),
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export const ReportTypeSchema = z.enum(["MISSING_LANDMARK", "CHANGED_LANDMARK", "BLOCKED_PATH"]);
export const ReportStatusSchema = z.enum(["OPEN", "SUPERSEDED", "RESOLVED", "DISMISSED"]);

export const MIN_JUSTIFICATION_LENGTH = 3;
export const MAX_JUSTIFICATION_LENGTH = 500;
const JustificationSchema = z.string().trim().min(MIN_JUSTIFICATION_LENGTH).max(MAX_JUSTIFICATION_LENGTH);

export const ReportSchema = z.object({
  id: IdSchema,
  routeId: IdSchema,
  routeVersion: VersionSchema,
  checkpointIndex: z.number().int().min(0),
  type: ReportTypeSchema,
  note: z.string().max(MAX_NOTE_LENGTH).optional(),
  status: ReportStatusSchema,
  occurrenceCount: z.number().int().min(1),
  /** Set once, when the 3rd occurrence notified the author. Reporter ids are never exposed. */
  authorNotifiedAt: IsoDateTimeSchema.optional(),
  /** Author justification, required when the report is DISMISSED. */
  justification: JustificationSchema.optional(),
  createdAt: IsoDateTimeSchema,
});

// ---------------------------------------------------------------------------
// Journey and navigation
// ---------------------------------------------------------------------------
export const RecoveryEventSchema = z.object({
  routeId: IdSchema,
  routeVersion: VersionSchema,
  checkpointIndex: z.number().int().min(0),
  timestamp: IsoDateTimeSchema,
});

export const JourneySchema = z.object({
  id: IdSchema,
  routeId: IdSchema,
  routeVersion: VersionSchema,
  currentCheckpointIndex: z.number().int().min(0),
  status: z.enum(["IN_PROGRESS", "COMPLETED"]),
  recoveryEvents: z.array(RecoveryEventSchema),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const NavigationStatusSchema = z.enum([
  "IDLE",
  "ACTIVE",
  "CHECKPOINT_CONFIRMED",
  "UNCERTAIN",
  "COMPLETE",
]);

export const NavigationStateSchema = z.object({
  status: NavigationStatusSchema,
  currentCheckpointIndex: z.number().int().min(0),
  totalCheckpoints: z.number().int().min(0),
  recoveryEvents: z.array(RecoveryEventSchema),
});

export const NavigationActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("START") }),
  z.object({ type: z.literal("CONFIRM") }),
  z.object({ type: z.literal("REPORT_UNCERTAIN") }),
  z.object({ type: z.literal("ADVANCE") }),
  z.object({ type: z.literal("BACK") }),
]);

// ---------------------------------------------------------------------------
// Capability tokens
// ---------------------------------------------------------------------------
export const CapabilityTypeSchema = z.enum(["AUTHOR", "RECIPIENT"]);

export const CapabilityTokenResponseSchema = z.object({
  /** Plaintext token. Returned once, never stored. */
  token: CapabilityTokenStringSchema,
  shareUrl: z.string().url(),
  expiresAt: IsoDateTimeSchema.optional(),
});

// ---------------------------------------------------------------------------
// IndexedDB-only wrappers
// ---------------------------------------------------------------------------
export const SyncStatusSchema = z.enum(["SYNCED", "PENDING", "OFFLINE"]);

export const SavedRouteSchema = z.object({
  snapshot: RouteSnapshotSchema,
  savedAt: IsoDateTimeSchema,
  syncStatus: SyncStatusSchema,
});

export const PendingReportSchema = z.object({
  report: ReportSchema,
  retryCount: z.number().int().min(0).max(3),
  lastAttemptAt: IsoDateTimeSchema.optional(),
  /** Set when the item exhausted its 3 retries. */
  failed: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// API: error envelope
// ---------------------------------------------------------------------------
export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  /** Additive. HTTP 429 when the daily geo provider quota is spent. Distinct from RATE_LIMITED. */
  "QUOTA_EXHAUSTED",
]);

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    fields: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  }),
});

// ---------------------------------------------------------------------------
// API: requests and responses
// ---------------------------------------------------------------------------
// POST /api/compile
export const CompileRequestSchema = z.object({
  text: z.string().min(MIN_DIRECTION_TEXT_LENGTH).max(MAX_DIRECTION_TEXT_LENGTH),
  /** Skip the AI compiler and use the deterministic one. */
  preferLocal: z.boolean().optional(),
});
/** Which compiler produced the draft. */
export const CompilerKindSchema = z.enum(["ai", "rules"]);
/** Why the deterministic compiler was used instead of the AI compiler. */
export const AiFallbackReasonSchema = z.enum([
  "NO_KEY",
  "BUDGET",
  "DAILY_CAP",
  "RATE_LIMIT",
  "TIMEOUT",
  "INVALID_OUTPUT",
  "UPSTREAM_ERROR",
  "USER_PREFERS_LOCAL",
]);
export const CompileResponseSchema = z.object({
  draft: RouteDraftSchema,
  /** Additive. Absent in responses from older servers. */
  compiler: CompilerKindSchema.optional(),
  fallbackReason: AiFallbackReasonSchema.optional(),
  /** Additive. Number of AI items discarded (not verbatim, out of order or outside their step). */
  aiDroppedItems: z.number().int().min(0).optional(),
});
// GET /api/ai/status
export const AiStatusResponseSchema = z.object({
  available: z.boolean(),
  reason: AiFallbackReasonSchema.optional(),
  model: z.string(),
});

/** Cap on questions a publish request may carry. */
export const MAX_REQUEST_QUESTIONS = 200;
// POST /api/routes
export const CreateRouteRequestSchema = z.object({
  name: z.string().min(1).max(MAX_NAME_LENGTH),
  checkpoints: z.array(CheckpointSchema).min(2).max(MAX_CHECKPOINTS),
  /** Optional. When present, the server runs the full publish gate: any unresolved question gives 422. */
  clarificationQuestions: z.array(ClarificationQuestionSchema).max(MAX_REQUEST_QUESTIONS).optional(),
  /** Additive. SHA-256 hex of a client-held author secret. Old clients never send it. */
  authorTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** Additive. Author-saved provider geometry. Absent for routes without a routed path. */
  routedPath: RoutedPathSchema.optional(),
});
export const CreateRouteResponseSchema = z.object({
  routeId: IdSchema,
  version: VersionSchema,
  /** Optional in the schema only. Servers still return it to clients that sent no authorTokenHash. */
  token: CapabilityTokenStringSchema.optional(),
  /** Optional in the schema only, see `token`. */
  shareUrl: z.string().url().optional(),
  /** Echo of the stored hash. Present only when the request carried authorTokenHash. */
  authorTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

// GET /api/routes/:shareToken
export const RouteSnapshotResponseSchema = z.object({
  route: RouteSnapshotSchema,
  /** Route revision. Changes on every mutation, so clients can detect a stale saved copy. */
  revision: z.number().int().min(1),
});

// POST /api/routes/:routeId/tokens/rotate (author only). Replaces the RECIPIENT token.
export const RotateTokenRequestSchema = z.object({
  /** Optional expiry for the new token. */
  expiresAt: IsoDateTimeSchema.optional(),
});
export const RotateTokenResponseSchema = z.object({ shareUrl: z.string().url() });

// DELETE /api/routes/:routeId (author only)
export const RevokeRouteResponseSchema = z.object({
  routeId: IdSchema,
  status: z.literal("REVOKED"),
});

// POST /api/routes/:routeId/reports
export const CreateReportRequestSchema = z.object({
  /** Route version the traveler was following. Falls back to X-Route-Version, then the current version. */
  routeVersion: VersionSchema.optional(),
  checkpointIndex: z.number().int().min(0),
  type: ReportTypeSchema,
  note: z.string().max(MAX_NOTE_LENGTH).optional(),
});
export const CreateReportResponseSchema = z.object({ reportId: IdSchema });

// GET /api/routes/:routeId/reports (author only)
export const ReportsResponseSchema = z.object({ reports: z.array(ReportSchema) });

// PATCH /api/routes/:routeId/reports/:reportId (author only)
export const UpdateReportRequestSchema = z
  .object({
    status: ReportStatusSchema,
    justification: JustificationSchema.optional(),
  })
  .refine((v) => v.status !== "DISMISSED" || v.justification !== undefined, {
    path: ["justification"],
    message: "A justification of 3 to 500 characters is required to dismiss a report.",
  });
export const UpdateReportResponseSchema = z.object({ report: ReportSchema });

// POST /api/routes/:routeId/versions
export const PublishVersionRequestSchema = z.object({
  checkpoints: z.array(CheckpointSchema).min(2).max(MAX_CHECKPOINTS),
  /** Optional. When present, the server runs the full publish gate: any unresolved question gives 422. */
  clarificationQuestions: z.array(ClarificationQuestionSchema).max(MAX_REQUEST_QUESTIONS).optional(),
  /** Additive. Author-saved provider geometry. */
  routedPath: RoutedPathSchema.optional(),
});
export const PublishVersionResponseSchema = z.object({
  version: VersionSchema,
  token: CapabilityTokenStringSchema,
  shareUrl: z.string().url(),
});

// ---------------------------------------------------------------------------
// Geo_Proxy (geo-discovery). Quota exhaustion is NOT a body here: it is an error envelope,
// HTTP 429 with code QUOTA_EXHAUSTED. Only a missing key is a 200 "unavailable" body.
// ---------------------------------------------------------------------------
export const GeoStatusResponseSchema = z.object({
  available: z.boolean(),
  reason: z.enum(["NO_KEY", "QUOTA_EXHAUSTED"]).optional(),
});
/** HTTP 200 from autocomplete, reverse and route when GEOAPIFY_API_KEY is not configured. */
export const GeoUnavailableResponseSchema = z.object({
  available: z.literal(false),
  reason: z.literal("NO_KEY"),
});

export const GeoPlaceCandidateSchema = z.object({
  label: z.string(),
  placeType: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const GeoAutocompleteRequestSchema = z.object({
  text: z.string().min(3).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  countrycode: z.string().regex(/^[a-z]{2}$/).optional(),
  /** True when lat/lon is a consented device position. Such a request is never cached. */
  consented: z.boolean().optional(),
});
export const GeoAutocompleteResponseSchema = z.union([
  z.object({ candidates: z.array(GeoPlaceCandidateSchema).max(20), attribution: z.string() }),
  GeoUnavailableResponseSchema,
]);

export const GeoReverseRequestSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** True for a consented device-position lookup. Reverse lookups are never cached either way. */
  consented: z.boolean().optional(),
});
export const GeoReverseResponseSchema = z.union([
  z.object({ candidate: GeoPlaceCandidateSchema.nullable(), attribution: z.string() }),
  GeoUnavailableResponseSchema,
]);

export const GeoRouteRequestSchema = z.object({
  mode: z.enum(["walk", "drive"]),
  waypoints: z.array(CoordinateSchema).min(2).max(10),
  /** True when any waypoint is a consented device position. Such a request is never cached. */
  consented: z.boolean().optional(),
});
/**
 * `computedFor` and `savedBy` are left out: the server does not know the editor's checkpoints and
 * does not save the path for anyone. The web layer adds both when the author keeps the path.
 */
export const GeoRouteStepSchema = z.object({
  instruction: z.string().min(1).max(500),
  provenance: z.literal("provider"),
  /** A point from the provider geometry at the step's from_index. Absent when the provider gave none. */
  coordinate: CoordinateSchema.optional(),
});
export const GeoRouteLegSchema = z.object({ steps: z.array(GeoRouteStepSchema).max(500) });
export const GeoRouteResponseSchema = z.union([
  z.object({
    route: RoutedPathSchema.omit({ computedFor: true, savedBy: true })
      .extend({ legs: z.array(GeoRouteLegSchema).max(10) })
      .nullable(),
  }),
  GeoUnavailableResponseSchema,
]);
