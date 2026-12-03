// Runtime-agnostic security policy constants shared by Express (helmet) and Workers.

/** Strict Content-Security-Policy from security.md. */
export const cspDirectives: Readonly<Record<string, readonly string[]>> = {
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
};

/** Serialize directives into a CSP header value. */
export function cspHeaderValue(directives: Readonly<Record<string, readonly string[]>> = cspDirectives): string {
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/** Same max-age and includeSubDomains as the Express production config. */
export const HSTS_VALUE = "max-age=63072000; includeSubDomains";
