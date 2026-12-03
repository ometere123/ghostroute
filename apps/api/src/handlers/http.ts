// Framework-agnostic helpers for handlers. No Express imports, so handlers port to Workers.
import type { z } from "zod";
import type { ApiError } from "@ghostroute/core";
import { redactString } from "../logger";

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

/**
 * Per-field messages. Zod messages mostly describe the rule, but some echo the submitted value
 * (for example "Invalid enum value. Expected 'A' | 'B', received '<value>'"). Run them through the
 * token redactor so a capability token sent in the wrong field never comes back in an error body.
 */
export function toFieldErrors(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: redactString(i.message) }));
}
