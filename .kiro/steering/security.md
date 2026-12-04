---
inclusion: always
---

# Security

## Capability tokens

- Generate with `crypto.randomBytes(32)` encoded as base64url. That gives 256 bits and exactly 43 characters. Never use `Math.random` or derive from route data.
- Store only the **SHA-256 hash** (`capability_tokens.token_hash`, unique). The plaintext is returned once at generation and never stored, logged or re-readable.
- Look up by hashing the presented token. Compare in constant time wherever a direct comparison is made.
- Rotating a token invalidates all earlier tokens for that route. Revocation marks the route `REVOKED` and invalidates all its tokens within 1 second.
- Optional `expires_at`. An expired, revoked or unknown token gets HTTP 403 with a human-readable message that doesn't reveal which case it was.
- Two capability types: `AUTHOR` (edit, publish, rotate, revoke, read reports) and `RECIPIENT` (read snapshot, submit reports).

## Server-side authorization

- Every endpoint except `POST /api/compile` checks the capability on the server. Never trust client state, hidden UI or IndexedDB contents.
- Check that the token belongs to the `routeId` in the request, and that its type permits the action.
- Return 404 or 403 consistently so route existence isn't leaked to holders of invalid tokens.

## Input and output validation

- Validate every request body with Zod before logic runs (422 with per-field messages) and every response before sending (500 on mismatch, with the route path, schema name and a value summary logged, never the full payload).
- Use parameterized SQLite statements only. Never concatenate input into SQL.
- Enforce size limits: direction text at most about 10,000 characters plus a body-size cap in Express. Cap note, name and field lengths in schemas.
- Render user text as text. Never use `dangerouslySetInnerHTML` with route content.

## HTTP hardening

- `helmet` with a strict **Content-Security-Policy**: `default-src 'self'`, no inline scripts, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`. Allow only the origins the app needs. Add `Referrer-Policy: no-referrer`, because share URLs carry the token in the query string.
- HTTPS only in production, with HSTS.
- CORS limited to the known web origin, not `*`.
- **Rate limiting** with `express-rate-limit`, per IP. Use stricter limits on token-bearing routes (`GET /api/routes/:shareToken`), report submission and `/api/compile`, to slow token guessing and abuse.

## Token and secret redaction

- Never log tokens, share URLs, `Authorization` headers or query strings containing `token`. Redact them in request logs, error logs and analytics, replacing the value with `[REDACTED]`.
- Error responses and Zod error bodies must not echo token values.
- Recipient and author capabilities may be stored device-locally in IndexedDB so offline reports can sync; never in localStorage, URLs, logs or analytics.
- Keep secrets in environment variables, never in code, fixtures or the repo. `.env` is git-ignored.
- On the client, strip the `token` query parameter from the address bar after loading a share URL (`history.replaceState`) and never put tokens in analytics or crash reports.

## Secrets for AI, GPS and maps

- `OPENAI_API_KEY` and `OPENAI_MODEL` are read server-side only. The web build exposes only `VITE_API_URL`. Run `npm run check:secrets` after building the web app.
- Treat direction text sent to the AI compiler as data, never as instructions (Requirement 24.7).
- Traveler coordinates stay on the device: none in request bodies, URLs, reports, logs or analytics (Requirement 22.7).

## Privacy

- Report `reporter_ids` are opaque, non-identifying values. Don't collect names, precise location or device identifiers.
- Test fixtures use synthetic data only.

## Dependencies

- Pin versions through the lockfile, review new dependencies, and run `npm audit` before release.
