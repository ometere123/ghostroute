import type { Database } from "../../db/database";

/**
 * Geo_Proxy quota counters. Same atomicity pattern as ai/ledger.ts: every counter is ONE
 * `INSERT ... SELECT ... WHERE (current + cost <= cap) ON CONFLICT DO UPDATE` statement, so two
 * concurrent requests can never both see "below cap". `meta.changes === 0` means the cap would be
 * exceeded and nothing was written. Only the `Database` interface is used (SQLite and D1).
 *
 * Order: device, then IP, then global. If a later counter rejects, the earlier increments are
 * refunded (a refund only lowers a counter, so no cap is ever exceeded).
 */

export type QuotaEndpoint = "autocomplete" | "reverse" | "route";
export type QuotaScope = "device" | "ip" | "global";
export type QuotaResult = { readonly ok: true } | { readonly ok: false; readonly scope: QuotaScope };

export const CREDIT_COST: Record<QuotaEndpoint, (waypoints?: number) => number> = {
  autocomplete: () => 1,
  reverse: () => 1,
  route: (waypoints = 2) => Math.max(1, waypoints - 1),
};

export const DEFAULT_GEO_DAILY_CAP = 2500;
export const DEFAULT_GEO_DAILY_CAP_PER_IP = 300;
export const DEFAULT_GEO_DAILY_CAP_PER_DEVICE = 150;
/** Bucket used when the IP hash or device id is missing or invalid. Still bounded by the other caps. */
export const UNKNOWN_BUCKET = "unknown";

export interface QuotaOptions {
  readonly dailyCreditCap: number;
  readonly perIpCap: number;
  readonly perDeviceCap: number;
}

export function loadQuotaOptions(env: Record<string, string | undefined>): QuotaOptions {
  const num = (v: string | undefined, d: number): number => {
    const n = v === undefined || v.trim() === "" ? NaN : Number(v);
    return Number.isInteger(n) && n > 0 ? n : d;
  };
  return {
    dailyCreditCap: num(env.GEO_DAILY_CAP, DEFAULT_GEO_DAILY_CAP),
    perIpCap: num(env.GEO_DAILY_CAP_PER_IP, DEFAULT_GEO_DAILY_CAP_PER_IP),
    perDeviceCap: num(env.GEO_DAILY_CAP_PER_DEVICE, DEFAULT_GEO_DAILY_CAP_PER_DEVICE),
  };
}

const DEVICE_ID = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * SHA-256 (hex) of the client-provided `X-GhostRoute-Device` id. A missing or malformed id maps to
 * the 'unknown' bucket. The id is a client hint, not an identity: it is used in addition to the IP cap.
 */
export async function hashDeviceId(raw: string | null | undefined): Promise<string> {
  if (typeof raw !== "string" || !DEVICE_ID.test(raw)) return UNKNOWN_BUCKET;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`device:${raw}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface ReserveInput {
  readonly day: string;
  readonly endpoint: QuotaEndpoint;
  readonly cost: number;
  /** SHA-256 hash of the client IP, or null/undefined for the 'unknown' bucket. */
  readonly ipHash?: string | null;
  /** Output of `hashDeviceId`, or null/undefined for the 'unknown' bucket. */
  readonly deviceHash?: string | null;
}

async function bumpKeyed(
  db: Database,
  table: "geo_usage_ip" | "geo_usage_device",
  keyCol: "ip_hash" | "device_hash",
  day: string,
  key: string,
  cost: number,
  cap: number,
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO ${table} (day, ${keyCol}, count)
       SELECT ?, ?, ?
       WHERE (SELECT COALESCE(SUM(count), 0) FROM ${table} WHERE day = ? AND ${keyCol} = ?) + ? <= ?
       ON CONFLICT(day, ${keyCol}) DO UPDATE SET count = count + excluded.count`,
    )
    .bind(day, key, cost, day, key, cost, cap)
    .run();
  return res.meta.changes === 1;
}

async function refundKeyed(
  db: Database,
  table: "geo_usage_ip" | "geo_usage_device",
  keyCol: "ip_hash" | "device_hash",
  day: string,
  key: string,
  cost: number,
): Promise<void> {
  await db
    .prepare(`UPDATE ${table} SET count = MAX(0, count - ?) WHERE day = ? AND ${keyCol} = ?`)
    .bind(cost, day, key)
    .run();
}

export async function reserveIfBelowCap(
  db: Database,
  options: QuotaOptions,
  input: ReserveInput,
): Promise<QuotaResult> {
  const { day, endpoint, cost } = input;
  if (!Number.isInteger(cost) || cost < 1) throw new RangeError("cost must be a positive integer");
  const deviceKey = input.deviceHash || UNKNOWN_BUCKET;
  const ipKey = input.ipHash || UNKNOWN_BUCKET;

  if (!(await bumpKeyed(db, "geo_usage_device", "device_hash", day, deviceKey, cost, options.perDeviceCap))) {
    return { ok: false, scope: "device" };
  }
  if (!(await bumpKeyed(db, "geo_usage_ip", "ip_hash", day, ipKey, cost, options.perIpCap))) {
    await refundKeyed(db, "geo_usage_device", "device_hash", day, deviceKey, cost);
    return { ok: false, scope: "ip" };
  }
  // The cap check is in the SELECT's WHERE so it also guards the first insert of a (day, endpoint) row.
  const res = await db
    .prepare(
      `INSERT INTO geo_usage (day, endpoint, count)
       SELECT ?, ?, ?
       WHERE (SELECT COALESCE(SUM(count), 0) FROM geo_usage WHERE day = ?) + ? <= ?
       ON CONFLICT(day, endpoint) DO UPDATE SET count = count + excluded.count`,
    )
    .bind(day, endpoint, cost, day, cost, options.dailyCreditCap)
    .run();
  if (res.meta.changes === 1) return { ok: true };

  await refundKeyed(db, "geo_usage_ip", "ip_hash", day, ipKey, cost);
  await refundKeyed(db, "geo_usage_device", "device_hash", day, deviceKey, cost);
  return { ok: false, scope: "global" };
}

/** Today's total global credits, for `GET /api/geo/status`. */
export async function globalUsage(db: Database, day: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COALESCE(SUM(count), 0) AS n FROM geo_usage WHERE day = ?`)
    .bind(day)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function isGlobalExhausted(db: Database, options: QuotaOptions, day: string): Promise<boolean> {
  return (await globalUsage(db, day)) >= options.dailyCreditCap;
}
