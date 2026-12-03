import { CompileRequestSchema, CompileResponseSchema, compile } from "@ghostroute/core";
import { errorResult, toFieldErrors, type HandlerResult } from "./http";

/**
 * POST /api/compile. Pipeline: validate request, run compiler, validate response.
 * No authorization (Requirement 18: compile is the one open endpoint).
 * `compiler: "local"` and `sourceMap` are not in CompileResponseSchema, so they are not returned.
 */
export function handleCompile(body: unknown): HandlerResult {
  const parsed = CompileRequestSchema.safeParse(body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  const { draft } = compile({ text: parsed.data.text });
  const out = CompileResponseSchema.safeParse({ draft });
  if (!out.success) {
    return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  }
  return { status: 200, body: out.data };
}
