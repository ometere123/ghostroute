// Property 41: D1 and SQLite adapters are equivalent
// **Validates: Requirements 20.1, 20.2**
//
// Differential test. The same generated sequence of repository operations runs against the
// better-sqlite3 adapter and against a real local D1 (Miniflare). Every operation result and the
// final contents of every table must match. Random ids are never generated inside an operation:
// ids, hashes and timestamps are derived from the run id and the step index, so both adapters see
// identical input.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../api/src/db/client";
import type { Database } from "../../api/src/db/database";
import {
  buildInsertIdempotencyStatement,
  buildInsertPublishIdempotencyStatement,
  findIdempotencyKey,
} from "../../api/src/db/idempotency";
import {
  buildIncrementOccurrenceStatement,
  buildInsertReportStatement,
  buildSyncPendingReportsStatement,
  findDuplicateReport,
  getReport,
  listReportsForRoute,
  updateReportStatus,
  type ReportStatus,
  type ReportType,
} from "../../api/src/db/reports";
import {
  RevisionConflictError,
  buildRevokeRouteStatement,
  createPublishedRoute,
  getCurrentRouteVersion,
  getRoute,
  listRouteVersions,
  publishRouteVersion,
} from "../../api/src/db/routes";
import { createSqliteDatabase } from "../../api/src/db/sqliteAdapter";
import {
  buildInsertTokenForVersionStatement,
  buildInsertTokenStatement,
  buildRevokeAllTokensStatement,
  findTokenByHash,
  rotateToken,
} from "../../api/src/db/tokens";
import { createUsageLedger, type UsageLedger } from "../../api/src/services/ai/ledger";
import { createD1Database } from "../src/d1Adapter";
import { createLocalD1, type LocalD1 } from "./d1Testkit";

// ---------------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------------
type Op =
  | { k: "create"; r: number }
  | { k: "publish"; r: number; mode: "none" | "current" | "stale"; withToken: boolean; withIdem: boolean }
  | { k: "rotate"; r: number; type: "AUTHOR" | "RECIPIENT" }
  | { k: "revoke"; r: number }
  | { k: "report"; r: number; version: number; cp: number; type: ReportType; reporter: boolean }
  | { k: "reportStatus"; r: number; pick: number; status: ReportStatus; note: boolean }
  | { k: "idemInsert"; scope: number; key: number }
  | { k: "idemFind"; scope: number; key: number }
  | { k: "failingBatch"; r: number }
  | { k: "reserve"; usd: number; ip: boolean }
  | { k: "settle"; pick: number; usd: number }
  | { k: "release"; pick: number }
  | { k: "cache"; key: number; ttlH: number; read: boolean };

const REPORT_TYPES: ReportType[] = ["MISSING_LANDMARK", "CHANGED_LANDMARK", "BLOCKED_PATH"];
const REPORT_STATUSES: ReportStatus[] = ["OPEN", "SUPERSEDED", "RESOLVED", "DISMISSED"];

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: fc.record({ k: fc.constant("create" as const), r: fc.nat(1) }), weight: 3 },
  {
    arbitrary: fc.record({
      k: fc.constant("publish" as const),
      r: fc.nat(1),
      mode: fc.constantFrom("none" as const, "current" as const, "stale" as const),
      withToken: fc.boolean(),
      withIdem: fc.boolean(),
    }),
    weight: 4,
  },
  { arbitrary: fc.record({ k: fc.constant("rotate" as const), r: fc.nat(1), type: fc.constantFrom("AUTHOR" as const, "RECIPIENT" as const) }), weight: 2 },
  { arbitrary: fc.record({ k: fc.constant("revoke" as const), r: fc.nat(1) }), weight: 1 },
  {
    arbitrary: fc.record({
      k: fc.constant("report" as const),
      // A small key space makes repeated (route, version, checkpoint, type) reports, and so dedup, likely.
      r: fc.constantFrom(0, 0, 0, 1),
      version: fc.constantFrom(1, 1, 2),
      cp: fc.constantFrom(0, 0, 1),
      type: fc.constantFrom(...REPORT_TYPES.slice(0, 2)),
      reporter: fc.boolean(),
    }),
    weight: 10,
  },
  {
    arbitrary: fc.record({
      k: fc.constant("reportStatus" as const),
      r: fc.nat(1),
      pick: fc.nat(5),
      status: fc.constantFrom(...REPORT_STATUSES),
      note: fc.boolean(),
    }),
    weight: 2,
  },
  { arbitrary: fc.record({ k: fc.constant("idemInsert" as const), scope: fc.nat(1), key: fc.nat(2) }), weight: 2 },
  { arbitrary: fc.record({ k: fc.constant("idemFind" as const), scope: fc.nat(1), key: fc.nat(2) }), weight: 1 },
  { arbitrary: fc.record({ k: fc.constant("failingBatch" as const), r: fc.nat(1) }), weight: 1 },
  {
    arbitrary: fc.record({ k: fc.constant("reserve" as const), usd: fc.integer({ min: 0, max: 40 }).map((n) => n / 100), ip: fc.boolean() }),
    weight: 4,
  },
  { arbitrary: fc.record({ k: fc.constant("settle" as const), pick: fc.nat(5), usd: fc.integer({ min: 0, max: 60 }).map((n) => n / 100) }), weight: 2 },
  { arbitrary: fc.record({ k: fc.constant("release" as const), pick: fc.nat(5) }), weight: 2 },
  { arbitrary: fc.record({ k: fc.constant("cache" as const), key: fc.nat(2), ttlH: fc.integer({ min: 0, max: 3 }), read: fc.boolean() }), weight: 1 },
);

/** Each step carries a clock advance, so the 48-hour dedup window and the stale-reservation sweep are exercised. */
const stepArb = fc.record({ op: opArb, advanceMin: fc.constantFrom(0, 1, 30, 60 * 20, 60 * 49) });
const sequenceArb = fc.array(stepArb, { minLength: 1, maxLength: 8 });

type Step = { op: Op; advanceMin: number };
const at0 = (op: Op): Step => ({ op, advanceMin: 0 });
/**
 * Fixed sequence run before the random ones. Dedup (two matching reports) and a ledger denial
 * (two same-day reserves over the 0.40 cap) are rare in random sequences of at most 8 steps, so
 * without this the coverage guard below failed on some seeds even though equivalence held.
 */
const COVERAGE_EXAMPLES: [Step[]][] = [
  [
    [
      at0({ k: "report", r: 0, version: 1, cp: 0, type: "MISSING_LANDMARK", reporter: false }), // inserted
      { op: { k: "report", r: 0, version: 1, cp: 0, type: "MISSING_LANDMARK", reporter: true }, advanceMin: 1 }, // dedup
      at0({ k: "reserve", usd: 0.3, ip: false }), // reserved
      at0({ k: "reserve", usd: 0.3, ip: true }), // denied (0.60 > 0.40 daily cap)
      at0({ k: "publish", r: 0, mode: "current", withToken: true, withIdem: true }), // published
      at0({ k: "publish", r: 0, mode: "stale", withToken: false, withIdem: false }), // conflict
      at0({ k: "rotate", r: 0, type: "RECIPIENT" }), // rotated
    ],
  ],
];

// ---------------------------------------------------------------------------------------------
// Interpreter. Pure function of (db, run id, steps): no randomness and no wall clock inside.
// ---------------------------------------------------------------------------------------------
const BASE_MS = Date.parse("2025-03-01T00:00:00.000Z");
const ERR = "ERROR";
const sid = (run: number, label: string, n: number): string => `r${run}-${label}-${n}`;

async function attempt<T>(fn: () => Promise<T>): Promise<T | typeof ERR> {
  try {
    return await fn();
  } catch {
    return ERR;
  }
}

async function runSteps(
  db: Database,
  ledger: UsageLedger,
  run: number,
  steps: { op: Op; advanceMin: number }[],
): Promise<unknown[]> {
  const results: unknown[] = [];
  let clock = BASE_MS;
  let counter = 0;
  const reservations: string[] = [];
  const nextId = (label: string) => sid(run, label, counter++);

  for (const { op, advanceMin } of steps) {
    clock += advanceMin * 60_000;
    const nowDate = new Date(clock);
    const now = nowDate.toISOString();
    const routeId = "r" in op ? sid(run, "route", op.r) : "";

    switch (op.k) {
      case "create": {
        results.push(
          await attempt(async () => {
            await createPublishedRoute(db, {
              routeId,
              versionId: nextId("ver"),
              authorTokenHash: nextId("authhash"),
              payload: JSON.stringify({ n: counter }),
              now,
            });
            return "created";
          }),
        );
        break;
      }
      case "publish": {
        results.push(
          await attempt(async () => {
            const route = await getRoute(db, routeId);
            const revision = route?.revision ?? 0;
            const expectedRevision = op.mode === "none" ? undefined : op.mode === "current" ? revision : revision + 7;
            const versionId = nextId("ver");
            const extra = [];
            if (op.withToken) {
              extra.push(
                buildInsertTokenForVersionStatement(
                  db,
                  { id: nextId("tok"), routeId, tokenHash: nextId("hash"), capabilityType: "RECIPIENT", now },
                  versionId,
                ),
              );
            }
            if (op.withIdem) {
              extra.push(
                buildInsertPublishIdempotencyStatement(
                  db,
                  { keyHash: nextId("idem"), scope: `publish:${routeId}`, requestHash: "req", statusCode: 200, now },
                  versionId,
                ),
              );
            }
            try {
              const v = await publishRouteVersion(db, {
                routeId,
                versionId,
                payload: JSON.stringify({ n: counter }),
                now,
                ...(expectedRevision !== undefined ? { expectedRevision } : {}),
                extraStatements: extra,
              });
              return { published: v.version_number, status: v.status };
            } catch (e) {
              if (e instanceof RevisionConflictError) return "conflict";
              throw e;
            }
          }),
        );
        break;
      }
      case "rotate": {
        results.push(
          await attempt(async () => {
            await rotateToken(db, { id: nextId("tok"), routeId, tokenHash: nextId("hash"), capabilityType: op.type, now });
            return "rotated";
          }),
        );
        break;
      }
      case "revoke": {
        results.push(
          await attempt(async () => {
            const res = await db.batch([buildRevokeRouteStatement(db, routeId, now), buildRevokeAllTokensStatement(db, routeId, now)]);
            return res.map((x) => x.meta.changes);
          }),
        );
        break;
      }
      case "report": {
        results.push(
          await attempt(async () => {
            const reporterId = op.reporter ? nextId("reporter") : undefined;
            const dup = await findDuplicateReport(db, {
              routeId,
              routeVersion: op.version,
              checkpointIndex: op.cp,
              reportType: op.type,
              now,
            });
            if (dup) {
              await db.batch([
                buildIncrementOccurrenceStatement(db, dup.id, now, reporterId),
                buildSyncPendingReportsStatement(db, routeId),
              ]);
              return { dedup: await getReport(db, dup.id) };
            }
            const id = nextId("rep");
            await db.batch([
              buildInsertReportStatement(db, {
                id,
                routeId,
                routeVersion: op.version,
                checkpointIndex: op.cp,
                reportType: op.type,
                note: "synthetic note",
                ...(reporterId ? { reporterId } : {}),
                now,
              }),
              buildSyncPendingReportsStatement(db, routeId),
            ]);
            return { inserted: await getReport(db, id), route: await getRoute(db, routeId) };
          }),
        );
        break;
      }
      case "reportStatus": {
        results.push(
          await attempt(async () => {
            const list = await listReportsForRoute(db, routeId);
            const target = list[op.pick % Math.max(list.length, 1)];
            if (!target) return "no-report";
            const changed = await updateReportStatus(db, routeId, target.id, op.status, now, op.note ? "synthetic" : null);
            return { changed, report: await getReport(db, target.id) };
          }),
        );
        break;
      }
      case "idemInsert": {
        results.push(
          await attempt(async () => {
            const routeForKey = sid(run, "route", 0);
            await buildInsertIdempotencyStatement(db, {
              keyHash: sid(run, "ikey", op.key),
              routeId: routeForKey,
              scope: `scope${op.scope}`,
              requestHash: "h",
              statusCode: 201,
              responseBody: "{}",
              now,
            }).run();
            return "inserted";
          }),
        );
        break;
      }
      case "idemFind": {
        results.push(await attempt(() => findIdempotencyKey(db, `scope${op.scope}`, sid(run, "ikey", op.key))));
        break;
      }
      case "failingBatch": {
        // Second statement repeats the first token hash, so it violates UNIQUE(token_hash).
        const hash = nextId("hash");
        results.push(
          await attempt(async () => {
            const mk = () => buildInsertTokenStatement(db, { id: nextId("tok"), routeId, tokenHash: hash, capabilityType: "RECIPIENT", now });
            await db.batch([mk(), mk()]);
            return "unexpected-success";
          }),
        );
        // Nothing from the failed batch may remain.
        results.push(await attempt(async () => (await findTokenByHash(db, hash))?.id ?? null));
        break;
      }
      case "reserve": {
        const r = await attempt(() =>
          ledger.reserve({
            estimateUsd: op.usd,
            requestHash: nextId("rh"),
            model: "synthetic-model",
            now: nowDate,
            ipHash: op.ip ? "iphash" : null,
          }),
        );
        if (r !== ERR && "reservation" in r) {
          reservations.push(r.reservation.id);
          results.push({ reserved: r.reservation.reservedUsd, day: r.reservation.day });
        } else {
          results.push(r);
        }
        break;
      }
      case "settle": {
        const id = reservations[op.pick % Math.max(reservations.length, 1)];
        results.push(id ? await attempt(() => ledger.settle(id, { actualUsd: op.usd, inputTokens: 10, outputTokens: 5 })) : "no-reservation");
        break;
      }
      case "release": {
        const id = reservations[op.pick % Math.max(reservations.length, 1)];
        results.push(id ? await attempt(() => ledger.release(id)) : "no-reservation");
        break;
      }
      case "cache": {
        results.push(
          await attempt(async () => {
            const key = sid(run, "cache", op.key);
            await ledger.putCached(key, JSON.stringify({ n: counter }), nowDate, op.ttlH * 3_600_000);
            return op.read ? await ledger.getCached(key, nowDate) : "put";
          }),
        );
        break;
      }
    }
  }
  // Final reads through the repository API (D1 calls cost about 50 ms each on Windows, so keep few).
  for (const r of [0, 1]) {
    results.push(await attempt(() => listRouteVersions(db, routeIdOf(run, r))));
    results.push(await attempt(() => getCurrentRouteVersion(db, routeIdOf(run, r))));
    results.push(await attempt(() => getRoute(db, routeIdOf(run, r))));
  }
  return results;
}

const routeIdOf = (run: number, r: number) => sid(run, "route", r);

// ---------------------------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------------------------
const TABLES_IN_DELETE_ORDER = ["idempotency_keys", "reports", "capability_tokens", "route_versions", "routes", "ai_usage", "ai_cache"] as const;

function normalizeRows(table: string, rows: Record<string, unknown>[]): string[] {
  return rows
    // ai_usage ids come from crypto.randomUUID() inside the ledger, so they cannot match.
    .map((row) => JSON.stringify(table === "ai_usage" ? { ...row, id: "#" } : row, Object.keys(row).sort()))
    .sort();
}

async function snapshot(db: Database): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TABLES_IN_DELETE_ORDER) {
    const { results } = await db.prepare(`SELECT * FROM ${table}`).bind().all<Record<string, unknown>>();
    out[table] = normalizeRows(table, results);
  }
  return out;
}

/** Same snapshot in a single D1 round trip. */
async function snapshotD1(d1: D1Database): Promise<Record<string, string[]>> {
  const res = await d1.batch(TABLES_IN_DELETE_ORDER.map((t) => d1.prepare(`SELECT * FROM ${t}`)));
  const out: Record<string, string[]> = {};
  TABLES_IN_DELETE_ORDER.forEach((table, i) => {
    out[table] = normalizeRows(table, (res[i]?.results ?? []) as Record<string, unknown>[]);
  });
  return out;
}
/** Empty the tables with global state. `route_versions` rejects DELETE by trigger, so routes, versions, tokens and reports are kept and isolated by unique run ids instead. */
async function resetMutableTables(db: Database): Promise<void> {
  for (const table of ["idempotency_keys", "ai_usage", "ai_cache"] as const) {
    await db.prepare(`DELETE FROM ${table}`).bind().run();
  }
}

// ---------------------------------------------------------------------------------------------
describe("Property 41: D1 and SQLite adapters are equivalent", () => {
  let local: LocalD1;
  let sqlite: Database;
  let d1: Database;
  let sqliteLedger: UsageLedger;
  let d1Ledger: UsageLedger;
  let run = 0;
  const seen = new Set<string>();

  beforeAll(async () => {
    local = await createLocalD1();
    d1 = createD1Database(local.d1);
    sqlite = createSqliteDatabase(createDatabase(":memory:"));
    const ledgerOptions = { totalBudgetUsd: 0.7, dailyCapUsd: 0.4 };
    sqliteLedger = createUsageLedger(sqlite, ledgerOptions);
    d1Ledger = createUsageLedger(d1, ledgerOptions);
  });
  afterAll(async () => {
    await local?.dispose();
  });

  it("returns identical results and leaves identical table contents for any operation sequence", { timeout: 900_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(sequenceArb, async (steps) => {
        run += 1;
        // Routes, versions, tokens and reports are scoped by the unique run id. Tables with global
        // state (ledger, idempotency) are emptied so the budget starts fresh on both sides.
        await resetMutableTables(sqlite);
        await local.d1.batch(["idempotency_keys", "ai_usage", "ai_cache"].map((t) => local.d1.prepare(`DELETE FROM ${t}`)));
        // Parent rows used by idemInsert must exist on both sides (FK to routes).
        const seed = (db: Database) =>
          createPublishedRoute(db, {
            routeId: routeIdOf(run, 0),
            versionId: sid(run, "seedver", 0),
            authorTokenHash: sid(run, "seedhash", 0),
            payload: "{}",
            now: new Date(BASE_MS).toISOString(),
          });
        await seed(sqlite);
        await seed(d1);

        const a = await runSteps(sqlite, sqliteLedger, run, steps);
        const b = await runSteps(d1, d1Ledger, run, steps);
        expect(b).toEqual(a);
        const text = JSON.stringify(a);
        for (const marker of ["published", "conflict", "dedup", "inserted", "reserved", "denied", "rotated"]) {
          if (text.includes(`"${marker}"`) || text.includes(`"${marker}":`)) seen.add(marker);
        }

        const [sa, sb] = [await snapshot(sqlite), await snapshotD1(local.d1)];
        // route_versions, routes, tokens and reports accumulate across runs on both sides, always identically.
        expect(sb).toEqual(sa);
      }),
      // Examples count toward numRuns in fast-check, so add them to keep 100 random runs.
      { numRuns: 100 + COVERAGE_EXAMPLES.length, examples: COVERAGE_EXAMPLES },
    );
    // Guard against a vacuous pass: the generated sequences must actually reach the interesting paths.
    for (const marker of ["published", "conflict", "dedup", "inserted", "reserved", "denied", "rotated"]) {
      expect(seen, marker).toContain(marker);
    }
  });

  it("batch() is atomic on both adapters: a failing statement rolls back the whole batch", async () => {
    for (const [name, db] of [["sqlite", sqlite], ["d1", d1]] as const) {
      const routeId = sid(9000, `${name}-route`, 0);
      await createPublishedRoute(db, {
        routeId,
        versionId: sid(9000, `${name}-ver`, 0),
        authorTokenHash: sid(9000, `${name}-auth`, 0),
        payload: "{}",
        now: "2025-03-01T00:00:00.000Z",
      });
      const mk = (id: string, hash: string) =>
        buildInsertTokenStatement(db, { id, routeId, tokenHash: hash, capabilityType: "RECIPIENT", now: "2025-03-01T00:00:00.000Z" });
      await expect(
        db.batch([
          buildRevokeRouteStatement(db, routeId, "2025-03-01T00:00:01.000Z"),
          mk(`${name}-a`, `${name}-h1`),
          mk(`${name}-b`, `${name}-h1`), // UNIQUE(token_hash) violation
        ]),
      ).rejects.toBeTruthy();
      expect((await getRoute(db, routeId))?.status).toBe("PUBLISHED");
      expect(await findTokenByHash(db, `${name}-h1`)).toBeNull();
    }
  });
});
