// Framework-agnostic helpers for handlers. No Express imports, so handlers port to Workers.
import type { z } from "zod";
import type { ApiError } from "@ghostroute/core";

export interface HandlerResult<T = unknown> {
  status: number;
  body: T;
  /** Extra response headers (for example ETag). */
  headers?: Record<string, string>;
}

export function errorResult(
  status: number,
  code: ApiError["error"]["code"],
  message: string,
  fields?: { field: string; message: string }[],
): HandlerResult<ApiError> {
  return { status, body: { error: { code, message, ...(fields ? { fields } : {}) } } };
}

/** Per-field messages. Zod messages describe the rule and never echo the submitted value. */
export function toFieldErrors(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: i.message }));
}
