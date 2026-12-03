import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodTypeAny, z } from "zod";
import type { ApiError } from "@ghostroute/core";
import { redactString, summarizeValue, type Logger } from "../logger";

type FieldError = { field: string; message: string };

export function errorBody(
  code: ApiError["error"]["code"],
  message: string,
  fields?: FieldError[],
): ApiError {
  return { error: { code, message, ...(fields ? { fields } : {}) } };
}

/** Per-field messages. Some Zod messages echo the submitted value (enums), so redact token-like values. */
export function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: redactString(i.message) }));
}

/**
 * Step 1 of the handler pipeline (Requirement 18.1, 18.2): parse the body with Zod before any
 * business logic. On success `req.body` is replaced with the parsed value. On failure: 422.
 */
export function validateBody<S extends ZodTypeAny>(schema: S): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      res.status(422).json(errorBody("VALIDATION_ERROR", "Request validation failed.", toFieldErrors(result.error)));
      return;
    }
    req.body = result.data;
    next();
  };
}

/**
 * Step 4 of the handler pipeline (Requirement 18.3, 18.4): validate the response body before
 * sending. On mismatch, log route path, schema name and a value summary (never the payload)
 * and send a 500.
 */
export function sendValidated<S extends ZodTypeAny>(
  req: Request,
  res: Response,
  logger: Logger,
  schema: S,
  schemaName: string,
  value: unknown,
  status = 200,
): void {
  const result = schema.safeParse(value);
  if (!result.success) {
    logger.error(
      `Response schema mismatch route=${req.method} ${req.path} schema=${schemaName} ` +
        `actual=${summarizeValue(value)} fields=${result.error.issues.map((i) => i.path.join(".") || "(root)").join(",")}`,
    );
    res.status(500).json(errorBody("INTERNAL_ERROR", "Internal server error."));
    return;
  }
  res.status(status).json(result.data);
}
