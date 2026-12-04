// Typed GhostRoute API client.
//
// Usage:
//   import { compileDirections, createRoute, newIdempotencyKey, isNetworkError } from '../api/client';
//
// Base URL: `import.meta.env.VITE_API_URL` (default '' so the Vite dev proxy at /api works). Use
// `createApiClient({ baseUrl, fetch, timeoutMs })` for a custom instance (tests, a Worker origin).
//
// Functions (all return a Promise of the Zod-validated, typed response):
//   compileDirections(text, opts?)                              POST /api/compile
//   createRoute(req, idempotencyKey, opts?)                     POST /api/routes
//   getRoute(routeId, token, opts?)                             GET  /api/routes/:routeId
//   publishVersion(routeId, authorToken, req, expectedRevision?, idempotencyKey?, opts?)
//                                                               POST /api/routes/:routeId/versions (If-Match)
//   revokeRoute(routeId, authorToken, opts?)                    DELETE /api/routes/:routeId
//   rotateRecipientToken(routeId, authorToken, req?, opts?)     POST /api/routes/:routeId/tokens/rotate
//   createReport(routeId, recipientToken, req, idempotencyKey, opts?)  POST /api/routes/:routeId/reports
//   listReports(routeId, authorToken, opts?)                    GET  /api/routes/:routeId/reports
//   updateReport(routeId, authorToken, reportId, req, opts?)    PATCH /api/routes/:routeId/reports/:reportId
//
// Errors (always one of these two classes, never a raw TypeError/AbortError):
//   ApiError      The server answered. `status`, `code`, `message`, `fields` come from the error envelope.
//                 `code` is 'INVALID_RESPONSE' when the 2xx body failed schema validation or was not JSON,
//                 and 'UNKNOWN' when an error body was not a GhostRoute envelope (for example a proxy page).
//   NetworkError  No usable answer: `kind` is 'offline' (navigator.onLine is false), 'unreachable'
//                 (fetch rejected) or 'timeout' (the AbortController timer fired).
//   Use `isNetworkError(err)` / `isApiError(err)` to tell them apart, and `shouldFallBackToLocal(err)`
//   for the compile fallback rule.
//
// Tokens travel only in the `Authorization: Bearer` header. They never appear in URLs, error messages
// or logs. This module does not log.
import {
  AiStatusResponseSchema,
  ApiErrorSchema,
  CompileResponseSchema,
  CreateReportResponseSchema,
  CreateRouteResponseSchema,
  PublishVersionResponseSchema,
  ReportsResponseSchema,
  RevokeRouteResponseSchema,
  RotateTokenResponseSchema,
  RouteSnapshotResponseSchema,
  UpdateReportResponseSchema,
  type ApiErrorCode,
} from '@ghostroute/core';
import type {
  AiStatusResponse,
  CompileResponse,
  CreateReportRequest,
  CreateReportResponse,
  CreateRouteRequest,
  CreateRouteResponse,
  PublishVersionRequest,
  PublishVersionResponse,
  ReportsResponse,
  RevokeRouteResponse,
  RotateTokenRequest,
  RotateTokenResponse,
  RouteSnapshotResponse,
  UpdateReportRequest,
  UpdateReportResponse,
} from '@ghostroute/core';

/** Any Zod schema: only `safeParse` is needed (avoids a direct dependency on zod in the web package). */
interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export type ApiClientErrorCode = ApiErrorCode | 'INVALID_RESPONSE' | 'UNKNOWN';

export interface ApiFieldError {
  field: string;
  message: string;
}

/** The server answered with an error, or with a body that does not match its schema. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiClientErrorCode;
  readonly fields: ApiFieldError[];

  constructor(status: number, code: ApiClientErrorCode, message: string, fields: ApiFieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export type NetworkErrorKind = 'offline' | 'unreachable' | 'timeout';

/** No usable response: the device is offline, the backend is unreachable, or the request timed out. */
export class NetworkError extends Error {
  readonly kind: NetworkErrorKind;

  constructor(kind: NetworkErrorKind, message: string) {
    super(message);
    this.name = 'NetworkError';
    this.kind = kind;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
export const isNetworkError = (e: unknown): e is NetworkError => e instanceof NetworkError;

/** Compile fallback rule: network failure, 5xx, 429, or a 2xx body that is not a valid compile response. */
export function shouldFallBackToLocal(e: unknown): boolean {
  if (isNetworkError(e)) return true;
  if (isApiError(e)) return e.status >= 500 || e.status === 429 || e.code === 'INVALID_RESPONSE';
  return false;
}

/** A fresh Idempotency-Key (the API accepts 8 to 128 characters of letters, digits, . _ ~ -). */
export function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}

export interface RequestOptions {
  /** Abort the request from the caller (for example on unmount). Reported as an `unreachable` NetworkError. */
  signal?: AbortSignal;
  /** Overrides the client's default timeout for this call. */
  timeoutMs?: number;
}

/** Options for the compile call. preferLocal asks the server to skip its AI compiler (the user turned AI off). */
export interface CompileOptions extends RequestOptions {
  preferLocal?: boolean;
}

export interface ApiClientOptions {
  /** Base URL with no trailing slash. Defaults to `import.meta.env.VITE_API_URL ?? ''`. */
  baseUrl?: string;
  /** Defaults to the global `fetch`, looked up at call time. */
  fetch?: typeof fetch;
  /** Default 15000. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
/** The compile call is the first thing an author does, so give up sooner and use the local compiler. */
export const COMPILE_TIMEOUT_MS = 8_000;
/** With AI assistance the server may take longer (it has its own timeout and falls back to rules). */
export const AI_COMPILE_TIMEOUT_MS = 25_000;

interface CallSpec<T> {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  schema: ResponseSchema<T>;
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
}

const encode = encodeURIComponent;

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function call<T>(spec: CallSpec<T>, opts: RequestOptions = {}): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new NetworkError('offline', 'You are offline.');
    }

    const headers: Record<string, string> = { Accept: 'application/json', ...spec.headers };
    if (spec.body !== undefined) headers['Content-Type'] = 'application/json';
    if (spec.token !== undefined) headers['Authorization'] = `Bearer ${spec.token}`;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, opts.timeoutMs ?? defaultTimeout);
    const onCallerAbort = () => controller.abort();
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort();
      else opts.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
      let res: Response;
      try {
        res = await doFetch(`${baseUrl}${spec.path}`, {
          method: spec.method,
          headers,
          ...(spec.body !== undefined ? { body: JSON.stringify(spec.body) } : {}),
          signal: controller.signal,
          // The share token lives in headers; never send ambient cookies or a referrer.
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        if (timedOut) throw new NetworkError('timeout', 'The server took too long to respond.');
        throw new NetworkError('unreachable', 'Could not reach the GhostRoute server.');
      }

      let payload: unknown;
      let parsedJson = true;
      try {
        payload = await res.json();
      } catch {
        parsedJson = false;
      }

      if (!res.ok) throw toApiError(res.status, parsedJson ? payload : undefined);

      const parsed = parsedJson ? spec.schema.safeParse(payload) : null;
      if (!parsed || !parsed.success) {
        throw new ApiError(res.status, 'INVALID_RESPONSE', 'The server sent a response this app does not understand.');
      }
      return parsed.data;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  return {
    compileDirections: (text: string, opts: CompileOptions = {}): Promise<CompileResponse> => {
      const { preferLocal, ...request } = opts;
      return call(
        {
          method: 'POST',
          path: '/api/compile',
          schema: CompileResponseSchema,
          body: preferLocal ? { text, preferLocal: true } : { text },
        },
        { timeoutMs: preferLocal ? COMPILE_TIMEOUT_MS : AI_COMPILE_TIMEOUT_MS, ...request },
      );
    },

    /** GET /api/ai/status. Old servers answer 404, which callers treat as 'not available'. */
    getAiStatus: (opts?: RequestOptions): Promise<AiStatusResponse> =>
      call({ method: 'GET', path: '/api/ai/status', schema: AiStatusResponseSchema }, opts),

    /** `req.authorTokenHash` (optional, SHA-256 hex of a client-held author secret) is sent in the body as is. */
    createRoute: (
      req: CreateRouteRequest,
      idempotencyKey: string,
      opts?: RequestOptions,
    ): Promise<CreateRouteResponse> =>
      call(
        {
          method: 'POST',
          path: '/api/routes',
          schema: CreateRouteResponseSchema,
          body: req,
          headers: { 'Idempotency-Key': idempotencyKey },
        },
        opts,
      ),

    getRoute: (routeId: string, token: string, opts?: RequestOptions): Promise<RouteSnapshotResponse> =>
      call({ method: 'GET', path: `/api/routes/${encode(routeId)}`, schema: RouteSnapshotResponseSchema, token }, opts),

    /** `expectedRevision` becomes `If-Match: "<n>"`. A stale revision gives ApiError 409 CONFLICT. */
    publishVersion: (
      routeId: string,
      authorToken: string,
      req: PublishVersionRequest,
      expectedRevision?: number,
      idempotencyKey?: string,
      opts?: RequestOptions,
    ): Promise<PublishVersionResponse> =>
      call(
        {
          method: 'POST',
          path: `/api/routes/${encode(routeId)}/versions`,
          schema: PublishVersionResponseSchema,
          body: req,
          token: authorToken,
          headers: {
            ...(expectedRevision !== undefined ? { 'If-Match': `"${expectedRevision}"` } : {}),
            ...(idempotencyKey !== undefined ? { 'Idempotency-Key': idempotencyKey } : {}),
          },
        },
        opts,
      ),

    revokeRoute: (routeId: string, authorToken: string, opts?: RequestOptions): Promise<RevokeRouteResponse> =>
      call(
        { method: 'DELETE', path: `/api/routes/${encode(routeId)}`, schema: RevokeRouteResponseSchema, token: authorToken },
        opts,
      ),

    rotateRecipientToken: (
      routeId: string,
      authorToken: string,
      req: RotateTokenRequest = {},
      opts?: RequestOptions,
    ): Promise<RotateTokenResponse> =>
      call(
        {
          method: 'POST',
          path: `/api/routes/${encode(routeId)}/tokens/rotate`,
          schema: RotateTokenResponseSchema,
          body: req,
          token: authorToken,
        },
        opts,
      ),

    /** `req.routeVersion` should be the version the traveler was following. */
    createReport: (
      routeId: string,
      recipientToken: string,
      req: CreateReportRequest,
      idempotencyKey: string,
      opts?: RequestOptions,
    ): Promise<CreateReportResponse> =>
      call(
        {
          method: 'POST',
          path: `/api/routes/${encode(routeId)}/reports`,
          schema: CreateReportResponseSchema,
          body: req,
          token: recipientToken,
          headers: { 'Idempotency-Key': idempotencyKey },
        },
        opts,
      ),

    listReports: (routeId: string, authorToken: string, opts?: RequestOptions): Promise<ReportsResponse> =>
      call(
        { method: 'GET', path: `/api/routes/${encode(routeId)}/reports`, schema: ReportsResponseSchema, token: authorToken },
        opts,
      ),

    updateReport: (
      routeId: string,
      authorToken: string,
      reportId: string,
      req: UpdateReportRequest,
      opts?: RequestOptions,
    ): Promise<UpdateReportResponse> =>
      call(
        {
          method: 'PATCH',
          path: `/api/routes/${encode(routeId)}/reports/${encode(reportId)}`,
          schema: UpdateReportResponseSchema,
          body: req,
          token: authorToken,
        },
        opts,
      ),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

function toApiError(status: number, payload: unknown): ApiError {
  const envelope = ApiErrorSchema.safeParse(payload);
  if (envelope.success) {
    const { code, message, fields } = envelope.data.error;
    return new ApiError(status, code, message, fields ?? []);
  }
  if (status === 429) return new ApiError(status, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.');
  return new ApiError(status, 'UNKNOWN', `The server returned an unexpected error (${status}).`);
}

// Default client bound to the build-time base URL. `fetch` is looked up on every call.
const defaultClient = createApiClient();

export const compileDirections = defaultClient.compileDirections;
export const getAiStatus = defaultClient.getAiStatus;
export const createRoute = defaultClient.createRoute;
export const getRoute = defaultClient.getRoute;
export const publishVersion = defaultClient.publishVersion;
export const revokeRoute = defaultClient.revokeRoute;
export const rotateRecipientToken = defaultClient.rotateRecipientToken;
export const createReport = defaultClient.createReport;
export const listReports = defaultClient.listReports;
export const updateReport = defaultClient.updateReport;
