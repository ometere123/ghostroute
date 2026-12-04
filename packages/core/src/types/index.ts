// Types are always inferred from the Zod schemas. Never hand-write a parallel interface.
import type { z } from "zod";
import type * as S from "../schemas/index";

export type Provenance = z.infer<typeof S.ProvenanceSchema>;
export type Coordinate = z.infer<typeof S.CoordinateSchema>;
export type RoutedPath = z.infer<typeof S.RoutedPathSchema>;
export type GeoStatusResponse = z.infer<typeof S.GeoStatusResponseSchema>;
export type GeoUnavailableResponse = z.infer<typeof S.GeoUnavailableResponseSchema>;
export type GeoPlaceCandidate = z.infer<typeof S.GeoPlaceCandidateSchema>;
export type GeoAutocompleteRequest = z.infer<typeof S.GeoAutocompleteRequestSchema>;
export type GeoAutocompleteResponse = z.infer<typeof S.GeoAutocompleteResponseSchema>;
export type GeoReverseRequest = z.infer<typeof S.GeoReverseRequestSchema>;
export type GeoReverseResponse = z.infer<typeof S.GeoReverseResponseSchema>;
export type GeoRouteRequest = z.infer<typeof S.GeoRouteRequestSchema>;
export type GeoRouteResponse = z.infer<typeof S.GeoRouteResponseSchema>;
export type LandmarkCue = z.infer<typeof S.LandmarkCueSchema>;
export type GeographicAnchor = z.infer<typeof S.GeographicAnchorSchema>;
export type Checkpoint = z.infer<typeof S.CheckpointSchema>;
export type RouteStatus = z.infer<typeof S.RouteStatusSchema>;
export type Route = z.infer<typeof S.RouteSchema>;
export type RouteSnapshot = z.infer<typeof S.RouteSnapshotSchema>;

export type Confidence = z.infer<typeof S.ConfidenceSchema>;
export type CandidateLandmark = z.infer<typeof S.CandidateLandmarkSchema>;
export type CheckpointCandidate = z.infer<typeof S.CheckpointCandidateSchema>;
export type AmbiguityType = z.infer<typeof S.AmbiguityTypeSchema>;
export type AmbiguityReason = z.infer<typeof S.AmbiguityReasonSchema>;
export type Ambiguity = z.infer<typeof S.AmbiguitySchema>;
export type ClarificationQuestion = z.infer<typeof S.ClarificationQuestionSchema>;
export type RouteDraft = z.infer<typeof S.RouteDraftSchema>;

export type ReportType = z.infer<typeof S.ReportTypeSchema>;
export type ReportStatus = z.infer<typeof S.ReportStatusSchema>;
export type Report = z.infer<typeof S.ReportSchema>;

export type RecoveryEvent = z.infer<typeof S.RecoveryEventSchema>;
export type Journey = z.infer<typeof S.JourneySchema>;
export type NavigationStatus = z.infer<typeof S.NavigationStatusSchema>;
export type NavigationState = z.infer<typeof S.NavigationStateSchema>;
export type NavigationAction = z.infer<typeof S.NavigationActionSchema>;

export type CapabilityType = z.infer<typeof S.CapabilityTypeSchema>;
export type CapabilityTokenResponse = z.infer<typeof S.CapabilityTokenResponseSchema>;

export type SyncStatus = z.infer<typeof S.SyncStatusSchema>;
export type SavedRoute = z.infer<typeof S.SavedRouteSchema>;
export type PendingReport = z.infer<typeof S.PendingReportSchema>;

export type ApiErrorCode = z.infer<typeof S.ApiErrorCodeSchema>;
export type ApiError = z.infer<typeof S.ApiErrorSchema>;

export type CompileRequest = z.infer<typeof S.CompileRequestSchema>;
export type CompileResponse = z.infer<typeof S.CompileResponseSchema>;
export type CompilerKind = z.infer<typeof S.CompilerKindSchema>;
export type AiFallbackReason = z.infer<typeof S.AiFallbackReasonSchema>;
export type AiStatusResponse = z.infer<typeof S.AiStatusResponseSchema>;
export type CreateRouteRequest = z.infer<typeof S.CreateRouteRequestSchema>;
export type CreateRouteResponse = z.infer<typeof S.CreateRouteResponseSchema>;
export type RouteSnapshotResponse = z.infer<typeof S.RouteSnapshotResponseSchema>;
export type RotateTokenRequest = z.infer<typeof S.RotateTokenRequestSchema>;
export type RotateTokenResponse = z.infer<typeof S.RotateTokenResponseSchema>;
export type RevokeRouteResponse = z.infer<typeof S.RevokeRouteResponseSchema>;
export type CreateReportRequest = z.infer<typeof S.CreateReportRequestSchema>;
export type CreateReportResponse = z.infer<typeof S.CreateReportResponseSchema>;
export type ReportsResponse = z.infer<typeof S.ReportsResponseSchema>;
export type UpdateReportRequest = z.infer<typeof S.UpdateReportRequestSchema>;
export type UpdateReportResponse = z.infer<typeof S.UpdateReportResponseSchema>;
export type PublishVersionRequest = z.infer<typeof S.PublishVersionRequestSchema>;
export type PublishVersionResponse = z.infer<typeof S.PublishVersionResponseSchema>;
