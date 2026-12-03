import type { Context } from "hono";
import type { Database } from "../../api/src/db/database";

/**
 * GET /api/health. Same `{ status: "ok" }` as Express, plus `db` to show D1 is reachable.
 * Returns 503 with `status: "degraded"` when a trivial query fails. No error details are returned.
 */
export function createHealthHandler(db: Database) {
  return async (_c: Context): Promise<Response> => {
    let reachable = false;
    try {
      const row = await db.prepare("SELECT 1 AS ok").bind().first<{ ok: number }>();
      reachable = row?.ok === 1;
    } catch {
      reachable = false;
    }
    return new Response(JSON.stringify(reachable ? { status: "ok", db: "ok" } : { status: "degraded", db: "unreachable" }), {
      status: reachable ? 200 : 503,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  };
}
