import { type Checkpoint, type ReportType } from "@ghostroute/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDatabase } from "../db/client";
import type { Database } from "../db/database";
import { DEDUP_WINDOW_MS, listReportsForRoute } from "../db/reports";
import { createSqliteDatabase } from "../db/sqliteAdapter";
import { handleCreateReport, type AuthorNotification } from "./reports";
import { handleCreateRoute, type HandlerAuth } from "./routes";

const BASE = Date.parse("2025-01-01T00:00:00.000Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const CHECKPOINTS: Checkpoint[] = [
  { id: uuid(1), instruction: "Start at the blue gate", landmarkCues: [{ id: uuid(2), description: "Blue gate" }] },
  { id: uuid(3), instruction: "Turn left at the kiosk", landmarkCues: [{ id: uuid(4), description: "Kiosk" }] },
];
const TYPES: ReportType[] = ["MISSING_LANDMARK", "CHANGED_LANDMARK", "BLOCKED_PATH"];

async function setup(): Promise<{ db: Database; routeId: string; auth: HandlerAuth; notes: AuthorNotification[] }> {
  const db = createSqliteDatabase(createDatabase(":memory:"));
  const res = await handleCreateRoute(
    db,
    { body: { name: "Market road", checkpoints: CHECKPOINTS } },
    null,
    new Date(BASE),
    { webOrigin: "https://app.example.test" },
  );
  expect(res.status).toBe(201);
  const routeId = (res.body as { routeId: string }).routeId;
  return { db, routeId, auth: { tokenId: "t", routeId, type: "RECIPIENT" }, notes: [] };
}

async function report(
  ctx: Awaited<ReturnType<typeof setup>>,
  at: number,
  checkpointIndex: number,
  type: ReportType,
  idempotencyKey?: string,
) {
  return handleCreateReport(
    ctx.db,
    { routeId: ctx.routeId, body: { checkpointIndex, type }, idempotencyKey: idempotencyKey ?? null },
    ctx.auth,
    new Date(at),
    { notifyAuthor: (e) => void ctx.notes.push(e) },
  );
}

const eventArb = fc.record({
  checkpointIndex: fc.integer({ min: 0, max: 1 }),
  type: fc.constantFrom(...TYPES),
  // Gaps include exactly 48 h (the inclusive boundary) and just over it.
  gapMs: fc.oneof(
    fc.integer({ min: 0, max: 72 * 3600 * 1000 }),
    fc.constantFrom(0, DEDUP_WINDOW_MS - 1, DEDUP_WINDOW_MS, DEDUP_WINDOW_MS + 1),
  ),
});

describe("report deduplication", () => {
  // Property 24: Report deduplication
  // **Validates: Requirements 13.1, 13.2**
  it("increments a matching open report within 48 h, otherwise inserts a new row", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(eventArb, { minLength: 1, maxLength: 12 }), async (events) => {
        const ctx = await setup();
        // Reference model: last update time and count per open row, per (checkpoint, type).
        const model = new Map<string, { updatedAt: number; count: number }[]>();
        let rows = 0;
        let at = BASE;
        for (const e of events) {
          at += e.gapMs;
          const k = `${e.checkpointIndex}:${e.type}`;
          const list = model.get(k) ?? [];
          const open = list[list.length - 1];
          const before = (await listReportsForRoute(ctx.db, ctx.routeId)).length;
          const res = await report(ctx, at, e.checkpointIndex, e.type);
          expect(res.status === 200 || res.status === 201).toBe(true);
          const after = (await listReportsForRoute(ctx.db, ctx.routeId)).length;
          if (open && at - open.updatedAt <= DEDUP_WINDOW_MS) {
            open.updatedAt = at;
            open.count += 1;
            expect(res.status).toBe(200);
            expect(after).toBe(before);
          } else {
            list.push({ updatedAt: at, count: 1 });
            model.set(k, list);
            rows += 1;
            expect(res.status).toBe(201);
            expect(after).toBe(before + 1);
          }
        }
        const stored = await listReportsForRoute(ctx.db, ctx.routeId);
        expect(stored).toHaveLength(rows);
        const expectedCounts = [...model.values()].flat().map((r) => r.count).sort();
        expect(stored.map((r) => r.occurrence_count).sort()).toEqual(expectedCounts);
      }),
      { numRuns: 100 },
    );
  });

  // Property 24: Report deduplication (idempotent replay)
  // **Validates: Requirements 13.1, 13.2**
  it("replaying the same idempotency key never changes counts or rows", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ checkpointIndex: fc.integer({ min: 0, max: 1 }), type: fc.constantFrom(...TYPES) }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.integer({ min: 1, max: 4 }),
        async (events, replays) => {
          const ctx = await setup();
          const ids: string[] = [];
          for (const [i, e] of events.entries()) {
            const res = await report(ctx, BASE + i, e.checkpointIndex, e.type, `key-${i}-abcdefgh`);
            ids.push((res.body as { reportId: string }).reportId);
          }
          const snapshot = JSON.stringify(await listReportsForRoute(ctx.db, ctx.routeId));
          const notified = ctx.notes.length;
          for (let r = 0; r < replays; r++) {
            for (const [i, e] of events.entries()) {
              const res = await report(ctx, BASE + 1_000 + r, e.checkpointIndex, e.type, `key-${i}-abcdefgh`);
              expect(res.status).toBe(200);
              expect((res.body as { reportId: string }).reportId).toBe(ids[i]);
            }
          }
          expect(JSON.stringify(await listReportsForRoute(ctx.db, ctx.routeId))).toBe(snapshot);
          expect(ctx.notes).toHaveLength(notified);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("author notification threshold", () => {
  // Property 25: Author notification threshold
  // **Validates: Requirements 13.3**
  it("notifies exactly once when the count reaches 3, never below, never again beyond", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 0, max: 1 }),
        fc.constantFrom(...TYPES),
        async (n, checkpointIndex, type) => {
          const ctx = await setup();
          for (let i = 1; i <= n; i++) {
            await report(ctx, BASE + i * 60_000, checkpointIndex, type);
            expect(ctx.notes).toHaveLength(i >= 3 ? 1 : 0);
          }
          const [row] = await listReportsForRoute(ctx.db, ctx.routeId);
          expect(row?.occurrence_count).toBe(n);
          expect(row?.author_notified_at !== null).toBe(n >= 3);
          if (n >= 3) {
            expect(ctx.notes[0]).toMatchObject({ routeId: ctx.routeId, reportId: row?.id, occurrenceCount: 3 });
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  // Property 25: Author notification threshold (counts do not pool across keys)
  // **Validates: Requirements 13.3**
  it("does not notify when reports are spread over distinct dedup keys", async () => {
    const ctx = await setup();
    let at = BASE;
    for (const type of TYPES) {
      for (const checkpointIndex of [0, 1]) {
        at += 1000;
        await report(ctx, at, checkpointIndex, type);
        at += 1000;
        await report(ctx, at, checkpointIndex, type);
      }
    }
    expect(ctx.notes).toHaveLength(0);
    expect((await listReportsForRoute(ctx.db, ctx.routeId)).every((r) => r.occurrence_count === 2)).toBe(true);
  });
});
