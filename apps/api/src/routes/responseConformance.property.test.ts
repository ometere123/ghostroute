import {
  CompileResponseSchema,
  CreateReportResponseSchema,
  CreateRouteResponseSchema,
  PublishVersionResponseSchema,
  ReportStatusSchema,
  ReportsResponseSchema,
  RevokeRouteResponseSchema,
  RotateTokenResponseSchema,
  RouteSnapshotResponseSchema,
  UpdateReportResponseSchema,
} from "@ghostroute/core";
import * as fc from "fast-check";
import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import type { ZodTypeAny } from "zod";
import { bearer, createTestApp, makeCheckpoints, tokenFromShareUrl } from "./testkit";

const text = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9 ,.'-]{0,39}$/);
const shapeArb = fc.record(
  { instruction: text, cues: fc.array(text, { minLength: 1, maxLength: 3 }), recovery: text },
  { requiredKeys: ["instruction", "cues"] },
);
const checkpointsArb = (base: number) =>
  fc.array(shapeArb, { minLength: 2, maxLength: 6 }).map((shapes) => makeCheckpoints(shapes, base));

const justificationArb = fc.stringMatching(/^[a-z]{3,10}( [a-z]{1,10}){0,3}$/);
const reportArb = fc.record(
  {
    type: fc.constantFrom("MISSING_LANDMARK", "CHANGED_LANDMARK", "BLOCKED_PATH"),
    note: text,
    useVersion: fc.boolean(),
  },
  { requiredKeys: ["type", "useVersion"] },
);

function conforms(schema: ZodTypeAny, res: { status: number; body: unknown }, expected: number, name: string) {
  expect(res.status, name).toBe(expected);
  const parsed = schema.safeParse(res.body);
  expect(parsed.success, `${name} response must pass its core schema`).toBe(true);
}

describe("API response schema conformance", () => {
  // Property 31: API response schema conformance
  // **Validates: Requirements 18.3**
  it("every successful response body passes the matching core response schema", async () => {
    const t = createTestApp();
    await fc.assert(
      fc.asyncProperty(
        checkpointsArb(0),
        checkpointsArb(1000),
        fc.array(reportArb, { minLength: 1, maxLength: 3 }),
        fc.constantFrom(...ReportStatusSchema.options),
        justificationArb,
        fc.string({ minLength: 10, maxLength: 200 }),
        fc.boolean(),
        async (v1, v2, reports, status, justification, directions, withExpiry) => {
          const compiled = await request(t.app).post("/api/compile").send({ text: directions });
          conforms(CompileResponseSchema, compiled, 200, "compile");

          const created = await request(t.app).post("/api/routes").send({ name: "Road", checkpoints: v1 });
          conforms(CreateRouteResponseSchema, created, 201, "create");
          const routeId = created.body.routeId as string;
          const author = created.body.token as string;
          const recipient = tokenFromShareUrl(created.body.shareUrl);

          for (const token of [author, recipient]) {
            const got = await request(t.app).get(`/api/routes/${routeId}`).set(bearer(token));
            conforms(RouteSnapshotResponseSchema, got, 200, "get");
          }

          const reportIds: string[] = [];
          for (const r of reports) {
            const res = await request(t.app)
              .post(`/api/routes/${routeId}/reports`)
              .set(bearer(recipient))
              .send({
                checkpointIndex: v1.length - 1,
                type: r.type,
                ...(r.note !== undefined ? { note: r.note } : {}),
                ...(r.useVersion ? { routeVersion: 1 } : {}),
              });
            expect([200, 201]).toContain(res.status);
            conforms(CreateReportResponseSchema, res, res.status, "report");
            reportIds.push(res.body.reportId as string);
          }

          const listed = await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
          conforms(ReportsResponseSchema, listed, 200, "list reports");

          const patched = await request(t.app)
            .patch(`/api/routes/${routeId}/reports/${reportIds[0]}`)
            .set(bearer(author))
            .send(status === "DISMISSED" ? { status, justification } : { status });
          conforms(UpdateReportResponseSchema, patched, 200, "patch report");

          const published = await request(t.app)
            .post(`/api/routes/${routeId}/publish`)
            .set(bearer(author))
            .send({ checkpoints: v2 });
          conforms(PublishVersionResponseSchema, published, 200, "publish");

          const after = await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
          conforms(ReportsResponseSchema, after, 200, "list reports after publish");

          const rotated = await request(t.app)
            .post(`/api/routes/${routeId}/tokens/rotate`)
            .set(bearer(author))
            .send(withExpiry ? { expiresAt: "2030-01-01T00:00:00.000Z" } : {});
          conforms(RotateTokenResponseSchema, rotated, 200, "rotate");

          const revoked = await request(t.app).delete(`/api/routes/${routeId}`).set(bearer(author));
          conforms(RevokeRouteResponseSchema, revoked, 200, "revoke");
        },
      ),
      { numRuns: 100 },
    );
  });
});
