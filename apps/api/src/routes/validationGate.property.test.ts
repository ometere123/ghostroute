import {
  CompileRequestSchema,
  CreateReportRequestSchema,
  CreateRouteRequestSchema,
  PublishVersionRequestSchema,
  RotateTokenRequestSchema,
  UpdateReportRequestSchema,
} from "@ghostroute/core";
import * as fc from "fast-check";
import type supertest from "supertest";
import { request } from "./testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ZodTypeAny } from "zod";
import {
  bearer,
  createRoute,
  createTestApp,
  rowCounts,
  sampleCheckpoints,
  sampleCheckpointsV2,
} from "./testkit";

/** A request body that violates `schema`: arbitrary JSON objects and arrays, or one field of a valid body corrupted. */
function nonConforming(schema: ZodTypeAny, valid: Record<string, unknown>): fc.Arbitrary<unknown> {
  const fails = (v: unknown) => !schema.safeParse(v).success;
  const keys = Object.keys(valid);
  const arbitrary = fc.oneof(
    fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 }), { maxKeys: 5 }),
    fc.array(fc.jsonValue({ maxDepth: 2 }), { maxLength: 3 }),
  );
  const corrupted =
    keys.length === 0
      ? arbitrary
      : fc
          .tuple(fc.constantFrom(...keys), fc.jsonValue({ maxDepth: 2 }))
          .map(([k, v]) => ({ ...valid, [k]: v }));
  return fc.oneof(arbitrary, corrupted).filter(fails);
}

interface Endpoint {
  name: string;
  schema: ZodTypeAny;
  valid: Record<string, unknown>;
  call: (app: ReturnType<typeof createTestApp>["app"], ids: Ids, body: unknown) => supertest.Test;
  /** True when validation runs before authorization, so no SQL at all may run. */
  validatesFirst: boolean;
}

interface Ids {
  routeId: string;
  reportId: string;
  author: string;
  recipient: string;
}

const endpoints: Endpoint[] = [
  {
    name: "POST /api/compile",
    schema: CompileRequestSchema,
    valid: { text: "a long enough direction text" },
    call: (app, _ids, body) => request(app).post("/api/compile").send(body as object),
    validatesFirst: true,
  },
  {
    name: "POST /api/routes",
    schema: CreateRouteRequestSchema,
    valid: { name: "Road", checkpoints: sampleCheckpoints },
    call: (app, _ids, body) => request(app).post("/api/routes").send(body as object),
    validatesFirst: true,
  },
  {
    name: "POST /api/routes/:id/publish",
    schema: PublishVersionRequestSchema,
    valid: { checkpoints: sampleCheckpointsV2 },
    call: (app, ids, body) =>
      request(app).post(`/api/routes/${ids.routeId}/publish`).set(bearer(ids.author)).send(body as object),
    validatesFirst: true,
  },
  {
    name: "POST /api/routes/:id/versions",
    schema: PublishVersionRequestSchema,
    valid: { checkpoints: sampleCheckpointsV2 },
    call: (app, ids, body) =>
      request(app).post(`/api/routes/${ids.routeId}/versions`).set(bearer(ids.author)).send(body as object),
    validatesFirst: true,
  },
  {
    name: "POST /api/routes/:id/reports",
    schema: CreateReportRequestSchema,
    valid: { checkpointIndex: 0, type: "BLOCKED_PATH", note: "x" },
    call: (app, ids, body) =>
      request(app).post(`/api/routes/${ids.routeId}/reports`).set(bearer(ids.recipient)).send(body as object),
    validatesFirst: true,
  },
  {
    name: "PATCH /api/routes/:id/reports/:reportId",
    schema: UpdateReportRequestSchema,
    valid: { status: "RESOLVED" },
    call: (app, ids, body) =>
      request(app)
        .patch(`/api/routes/${ids.routeId}/reports/${ids.reportId}`)
        .set(bearer(ids.author))
        .send(body as object),
    validatesFirst: true,
  },
  {
    // No validateBody middleware: the authorizer runs first (read-only), then the handler validates.
    name: "POST /api/routes/:id/tokens/rotate",
    schema: RotateTokenRequestSchema,
    valid: { expiresAt: "2030-01-01T00:00:00.000Z" },
    call: (app, ids, body) =>
      request(app).post(`/api/routes/${ids.routeId}/tokens/rotate`).set(bearer(ids.author)).send(body as object),
    validatesFirst: false,
  },
];

const WRITE_SQL = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("API request validation gate", () => {
  // Property 30: API request validation gate
  // **Validates: Requirements 18.1, 18.2**
  for (const endpoint of endpoints) {
    it(`${endpoint.name}: a non-conforming body gets 422 with per-field errors and no DB write`, async () => {
      const t = createTestApp();
      const route = await createRoute(t);
      const made = await request(t.app)
        .post(`/api/routes/${route.routeId}/reports`)
        .set(bearer(route.recipient))
        .send({ checkpointIndex: 1, type: "MISSING_LANDMARK" });
      const ids: Ids = { ...route, reportId: made.body.reportId as string };

      const before = rowCounts(t.raw);
      const prepared: string[] = [];
      const original = t.raw.prepare.bind(t.raw);
      vi.spyOn(t.raw, "prepare").mockImplementation(((sql: string) => {
        prepared.push(sql);
        return original(sql);
      }) as typeof t.raw.prepare);

      await fc.assert(
        fc.asyncProperty(nonConforming(endpoint.schema, endpoint.valid), async (body) => {
          prepared.length = 0;
          const res = await endpoint.call(t.app, ids, body);
          expect(res.status).toBe(422);
          expect(res.body.error.code).toBe("VALIDATION_ERROR");
          const fields = res.body.error.fields as { field: string; message: string }[];
          expect(Array.isArray(fields)).toBe(true);
          expect(fields.length).toBeGreaterThan(0);
          for (const f of fields) {
            expect(typeof f.field).toBe("string");
            expect(f.message.length).toBeGreaterThan(0);
          }
          // No token or submitted value is echoed back.
          expect(JSON.stringify(res.body)).not.toContain(route.author);
          expect(JSON.stringify(res.body)).not.toContain(route.recipient);
          // No query ran before validation, and in every case no write ran.
          if (endpoint.validatesFirst) expect(prepared).toEqual([]);
          expect(prepared.filter((sql) => WRITE_SQL.test(sql))).toEqual([]);
        }),
        { numRuns: 100 },
      );

      vi.restoreAllMocks();
      expect(rowCounts(t.raw)).toEqual(before);
    });
  }
});
