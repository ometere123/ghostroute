// Zod schemas: the single source of truth for every shared shape (Requirements 19.2-19.4).
// Pure declarations only. No I/O.
import { z } from "zod";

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
export const LandmarkCueSchema = z.object({
  id: IdSchema,
  description: z.string().min(1).max(MAX_DESCRIPTION_LENGTH),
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
  source: z.enum(["device", "manual", "map-pin"]),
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
});
export const CreateRouteResponseSchema = z.object({
  routeId: IdSchema,
  version: VersionSchema,
  token: CapabilityTokenStringSchema,
  shareUrl: z.string().url(),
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
});
export const PublishVersionResponseSchema = z.object({
  version: VersionSchema,
  token: CapabilityTokenStringSchema,
  shareUrl: z.string().url(),
});
