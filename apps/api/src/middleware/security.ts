import cors from "cors";
import helmet from "helmet";
import type { RequestHandler } from "express";

export interface SecurityConfig {
  /** The one web origin allowed by CORS, e.g. https://app.example.com. */
  webOrigin?: string | undefined;
  production?: boolean | undefined;
}

/** helmet with the strict CSP from security.md, no-referrer, and HSTS in production. */
export function createSecurityMiddleware(config: SecurityConfig = {}): RequestHandler[] {
  const origin = config.webOrigin;
  const handlers: RequestHandler[] = [
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          "default-src": ["'self'"],
          "script-src": ["'self'"],
          "style-src": ["'self'"],
          "img-src": ["'self'", "data:"],
          "font-src": ["'self'"],
          "connect-src": ["'self'"],
          "worker-src": ["'self'"],
          "manifest-src": ["'self'"],
          "object-src": ["'none'"],
          "frame-ancestors": ["'none'"],
          "base-uri": ["'self'"],
          "form-action": ["'self'"],
        },
      },
      referrerPolicy: { policy: "no-referrer" },
      strictTransportSecurity: config.production
        ? { maxAge: 63_072_000, includeSubDomains: true }
        : false,
    }),
  ];
  // CORS limited to the known web origin; with none configured, no cross-origin access is granted.
  handlers.push(
    cors({
      origin: origin ?? false,
      methods: ["GET", "POST", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Capability-Token", "Idempotency-Key"],
    }),
  );
  return handlers;
}
