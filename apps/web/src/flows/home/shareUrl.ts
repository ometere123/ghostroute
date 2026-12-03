// parseShareUrl(input): { routeId, token } | null
// Reads a pasted GhostRoute share link, for example https://host/route/<routeId>?token=<token>.
// The host is ignored (links may come from another deployment), but the path and the token must have
// the exact shape the API produces: a UUID route id and a 43-character base64url token.
// Returns null for anything else. Never throws, and never returns or logs the input.
import { CAPABILITY_TOKEN_LENGTH } from '@ghostroute/core';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = new RegExp(`^[A-Za-z0-9_-]{${CAPABILITY_TOKEN_LENGTH}}$`);
const ROUTE_PATH = /^\/route\/([^/]+)\/?$/;

export interface ParsedShareUrl {
  routeId: string;
  token: string;
}

export function parseShareUrl(input: string): ParsedShareUrl | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(trimmed, 'https://ghostroute.invalid');
  } catch {
    return null;
  }
  const match = ROUTE_PATH.exec(url.pathname);
  const routeId = match?.[1];
  const token = url.searchParams.get('token');
  if (!routeId || !UUID.test(routeId) || !token || !TOKEN.test(token)) return null;
  return { routeId, token };
}

/** In-app path for a parsed link. */
export function shareUrlToPath({ routeId, token }: ParsedShareUrl): string {
  return `/route/${encodeURIComponent(routeId)}?token=${encodeURIComponent(token)}`;
}
