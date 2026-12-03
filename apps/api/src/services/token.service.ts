/**
 * Capability token primitives built on Web Crypto only (Node 20+ and Cloudflare Workers).
 * Do not import node:crypto here.
 */

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 32 random bytes (256 bits) as base64url: exactly 43 characters. */
export function generateCapabilityToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** SHA-256 of the UTF-8 plaintext as lowercase hex (64 characters). */
export async function hashToken(plaintext: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(plaintext));
  let hex = "";
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Constant-time comparison of two strings of any length: the loop always covers the longer
 * input and the length difference is folded into the result.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Share URL: `<webOrigin>/route/<routeId>?token=<token>`. The token travels in the query only. */
export function buildShareUrl(webOrigin: string, routeId: string, token: string): string {
  const url = new URL(`/route/${encodeURIComponent(routeId)}`, webOrigin);
  url.searchParams.set("token", token);
  return url.toString();
}
