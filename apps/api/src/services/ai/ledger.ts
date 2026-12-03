import type { Database } from "../../db/database";

/**
 * AI usage ledger (Requirement 26). Works on any `Database` implementation (better-sqlite3 and
 * Cloudflare D1) because it uses only prepare/bind/first/all/run and portable SQL.
 *
 * SCOPE: the budget covers only this app's own AI calls recorded here. It does not see other usage
 * on the same OpenAI account, so use a dedicated API key/project and set a provider-side limit too.
 *
 * ATOMICITY: D1 has no interactive transactions, so `reserve` is ONE `INSERT ... SELECT ... WHERE`
 * statement. The WHERE clause sums current spend and checks the total budget and the daily cap,
 * and the INSERT happens only if both pass. A single SQL statement is evaluated and applied
 * atomically by both SQLite (writers are serialized) and D1 (one Durable-Object-backed SQLite
 * writer), so two concurrent reservations can never both observe the same "free" budget: the
 * second one sees the first one's row. `meta.changes === 1` tells us whether the row was inserted.
 * The reason for a denial is looked up afterwards, purely for reporting.
 *
 * Spend per row: RESERVED counts `reserved_usd` (worst case), SETTLED counts `actual_usd`
 * (capped at `reserved_usd`), RELEASED counts nothing. Because settle can only lower a row's
 * contribution and release can only remove it, committed + reserved never rises after a
 * successful reserve.
 */

export type LedgerStatus = "RESERVED" | "SETTLED" | "RELEASED";
export type DenialReason = "TOTAL_BUDGET" | "DAILY_CAP";

export interface LedgerOptions {
  readonly totalBudgetUsd: number;
  readonly dailyCapUsd: number;
  /** RESERVED rows older than this are released on the next reserve (crash safety). Must exceed the AI request timeout. */
  readonly staleReservationMs?: number;
}

export interface Reservation {
  readonly id: string;
  readonly day: string;
  readonly reservedUsd: number;
}

export type ReserveResult = { readonly reservation: Reservation } | { readonly denied: DenialReason };

export interface SpendBucket {
  readonly committedUsd: number;
  readonly reservedUsd: number;
}

export interface SpendSummary {
  readonly totalCommitted: number;
  readonly totalReserved: number;
  readonly today: SpendBucket;
}

export interface SettleUsage {
  readonly actualUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ReserveInput {
  readonly estimateUsd: number;
  readonly requestHash: string;
  readonly model: string;
  readonly now: Date;
  /** Hash of the client IP, never the raw address. */
  readonly ipHash?: string | null;
}

export const DEFAULT_STALE_RESERVATION_MS = 5 * 60_000;

const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

const SPEND_EXPR = `CASE status WHEN 'RESERVED' THEN reserved_usd WHEN 'SETTLED' THEN actual_usd ELSE 0 END`;

export interface UsageLedger {
  reserve(input: ReserveInput): Promise<ReserveResult>;
  /** Record actual usage. Actual cost is capped at the reservation. Returns false if the row was not RESERVED. */
  settle(id: string, usage: SettleUsage): Promise<boolean>;
  /** Free a reservation after a failed or timed-out call. Returns false if the row was not RESERVED. */
  release(id: string): Promise<boolean>;
  spendSummary(now: Date): Promise<SpendSummary>;
  /** Number of AI reservations (any status) made by this IP hash since `since`. Used for the per-IP AI limit. */
  countRecentByIp(ipHash: string, since: Date): Promise<number>;
  getCached(requestHash: string, now: Date): Promise<string | null>;
  putCached(requestHash: string, responseJson: string, now: Date, ttlMs: number): Promise<void>;
}

export function createUsageLedger(db: Database, options: LedgerOptions): UsageLedger {
  const staleMs = options.staleReservationMs ?? DEFAULT_STALE_RESERVATION_MS;
  const total = r6(options.totalBudgetUsd);
  const daily = r6(options.dailyCapUsd);

  async function releaseStale(now: Date): Promise<void> {
    const cutoff = new Date(now.getTime() - staleMs).toISOString();
    await db
      .prepare(`UPDATE ai_usage SET status = 'RELEASED' WHERE status = 'RESERVED' AND created_at < ?`)
      .bind(cutoff)
      .run();
  }

  async function bucket(where: string, params: string[]): Promise<SpendBucket> {
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_usd ELSE 0 END), 0) AS committed,
                COALESCE(SUM(CASE WHEN status = 'RESERVED' THEN reserved_usd ELSE 0 END), 0) AS reserved
         FROM ai_usage ${where}`,
      )
      .bind(...params)
      .first<{ committed: number; reserved: number }>();
    return { committedUsd: r6(row?.committed ?? 0), reservedUsd: r6(row?.reserved ?? 0) };
  }

  async function spendSummary(now: Date): Promise<SpendSummary> {
    const all = await bucket("", []);
    return {
      totalCommitted: all.committedUsd,
      totalReserved: all.reservedUsd,
      today: await bucket("WHERE day = ?", [dayOf(now)]),
    };
  }

  return {
    async reserve(input) {
      const cost = r6(input.estimateUsd);
      if (!Number.isFinite(cost) || cost < 0) throw new RangeError("estimateUsd must be a non-negative number");
      await releaseStale(input.now);

      const id = crypto.randomUUID();
      const day = dayOf(input.now);
      const res = await db
        .prepare(
          `INSERT INTO ai_usage (id, created_at, day, request_hash, model, status, reserved_usd, actual_usd, ip_hash)
           SELECT ?, ?, ?, ?, ?, 'RESERVED', ?, 0, ?
           WHERE ROUND((SELECT COALESCE(SUM(${SPEND_EXPR}), 0) FROM ai_usage) + ?, 6) <= ?
             AND ROUND((SELECT COALESCE(SUM(${SPEND_EXPR}), 0) FROM ai_usage WHERE day = ?) + ?, 6) <= ?`,
        )
        .bind(
          id,
          input.now.toISOString(),
          day,
          input.requestHash,
          input.model,
          cost,
          input.ipHash ?? null,
          cost,
          total,
          day,
          cost,
          daily,
        )
        .run();
      if (res.meta.changes === 1) return { reservation: { id, day, reservedUsd: cost } };

      // Denied: classify for reporting. The total budget takes precedence over the daily cap.
      const s = await spendSummary(input.now);
      const totalSpent = s.totalCommitted + s.totalReserved;
      return { denied: r6(totalSpent + cost) > total ? "TOTAL_BUDGET" : "DAILY_CAP" };
    },

    async settle(id, usage) {
      // MIN() caps actual spend at the reservation, so settle can never raise total spend.
      const res = await db
        .prepare(
          `UPDATE ai_usage
           SET status = 'SETTLED', actual_usd = MIN(?, reserved_usd), input_tokens = ?, output_tokens = ?
           WHERE id = ? AND status = 'RESERVED'`,
        )
        .bind(
          Math.max(0, r6(usage.actualUsd)),
          Math.max(0, Math.trunc(usage.inputTokens)),
          Math.max(0, Math.trunc(usage.outputTokens)),
          id,
        )
        .run();
      return res.meta.changes === 1;
    },

    async release(id) {
      const res = await db
        .prepare(`UPDATE ai_usage SET status = 'RELEASED', actual_usd = 0 WHERE id = ? AND status = 'RESERVED'`)
        .bind(id)
        .run();
      return res.meta.changes === 1;
    },

    spendSummary,

    async countRecentByIp(ipHash, since) {
      const row = await db
        .prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE ip_hash = ? AND created_at >= ?`)
        .bind(ipHash, since.toISOString())
        .first<{ n: number }>();
      return row?.n ?? 0;
    },

    async getCached(requestHash, now) {
      const row = await db
        .prepare(`SELECT response_json FROM ai_cache WHERE request_hash = ? AND expires_at > ?`)
        .bind(requestHash, now.toISOString())
        .first<{ response_json: string }>();
      return row?.response_json ?? null;
    },

    async putCached(requestHash, responseJson, now, ttlMs) {
      await db
        .prepare(
          `INSERT INTO ai_cache (request_hash, created_at, expires_at, response_json) VALUES (?, ?, ?, ?)
           ON CONFLICT(request_hash) DO UPDATE SET
             created_at = excluded.created_at, expires_at = excluded.expires_at, response_json = excluded.response_json`,
        )
        .bind(requestHash, now.toISOString(), new Date(now.getTime() + ttlMs).toISOString(), responseJson)
        .run();
    },
  };
}
