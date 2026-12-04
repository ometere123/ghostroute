import type { Database } from "../../db/database";

/**
 * geo_cache: successful provider responses only, TTL at most 24 h. Keys are SHA-256 hashes, so no raw
 * coordinate or query text is ever stored as a key. Position-bound queries are never cached.
 */

export const MAX_GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type GeoCacheEndpoint = "autocomplete" | "reverse" | "route";

/**
 * Skip the cache for every reverse lookup (map-pin or device point) and for any request carrying
 * `consented: true` (device position, or a bias/waypoint derived from it).
 */
export function isCacheable(endpoint: GeoCacheEndpoint, consented?: boolean): boolean {
  return endpoint !== "reverse" && consented !== true;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function cacheKey(endpoint: GeoCacheEndpoint, params: unknown): Promise<string> {
  const data = new TextEncoder().encode(`geo:${endpoint}:${stable(params)}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getCached(db: Database, key: string, now: Date): Promise<string | null> {
  const row = await db
    .prepare(`SELECT response_json FROM geo_cache WHERE key = ? AND expires_at > ?`)
    .bind(key, now.toISOString())
    .first<{ response_json: string }>();
  return row?.response_json ?? null;
}

export async function putCached(
  db: Database,
  key: string,
  responseJson: string,
  now: Date,
  ttlMs: number = MAX_GEO_CACHE_TTL_MS,
): Promise<void> {
  const ttl = Math.min(Math.max(0, ttlMs), MAX_GEO_CACHE_TTL_MS);
  await db
    .prepare(
      `INSERT INTO geo_cache (key, expires_at, response_json) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at, response_json = excluded.response_json`,
    )
    .bind(key, new Date(now.getTime() + ttl).toISOString(), responseJson)
    .run();
}

/** Remove expired rows. Returns the number deleted. */
export async function purgeExpired(db: Database, now: Date): Promise<number> {
  const res = await db.prepare(`DELETE FROM geo_cache WHERE expires_at <= ?`).bind(now.toISOString()).run();
  return res.meta.changes;
}
