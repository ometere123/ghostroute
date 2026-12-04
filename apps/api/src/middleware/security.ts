import cors from "cors";
import helmet from "helmet";
import type { RequestHandler } from "express";
import { cspDirectives } from "./securityPolicy";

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
        directives: Object.fromEntries(Object.entries(cspDirectives).map(([k, v]) => [k, [...v]])),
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
      allowedHeaders: ["Content-Type", "Authorization", "X-Capability-Token", "Idempotency-Key", "X-GhostRoute-Device"],
    }),
  );
  return handlers;
}
