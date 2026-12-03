// Task 20.1: integration tests across every route handler (supertest, in-memory SQLite).
//
// Observed behaviour, documented here because security.md asks for consistent 403/404:
// - Every token-protected endpoint answers 403 with the same body for a missing, malformed,
//   unknown, wrong-route, wrong-type, expired or revoked token, and for a route that does not exist.
//   A holder of an invalid token can therefore not tell whether a route exists.
// - 404 is returned only when the caller is authorized for the route: an unknown report id under
//   the caller's own route, a report id from another route, and any unknown /api path.
// - Body validation runs before authorization on POST publish/versions, POST reports and PATCH
//   report, so an invalid body gets 422 even without a token. That reveals nothing about the route.
import {
  CompileResponseSchema,
  ReportsResponseSchema,
  RouteSnapshotResponseSchema,
} from "@ghostroute/core";
import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import {
  DIRECTIONS,
  bearer,
  createRoute,
  createTestApp,
  rowCounts,
  sampleCheckpoints,
  sampleCheckpointsV2,
  tokenFromShareUrl,
  uuid,
} from "./testkit";

const UNKNOWN_ROUTE = uuid(9999);
const FORBIDDEN_MESSAGE = "This link or token is not valid.";

describe("POST /api/compile", () => {
  it("compiles directions without any token", async () => {
    const t = createTestApp();
    const res = await request(t.app).post("/api/compile").send({ text: DIRECTIONS });
    expect(res.status).toBe(200);
    expect(CompileResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it("returns 422 with a per-field error for a 9-character text and writes nothing", async () => {
    const t = createTestApp();
    const before = rowCounts(t.raw);
    const res = await request(t.app).post("/api/compile").send({ text: "123456789" });
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toEqual([expect.objectContaining({ field: "text" })]);
    expect(rowCounts(t.raw)).toEqual(before);
  });
});

describe("POST /api/routes", () => {
  it("returns 422 for an empty name, too few checkpoints and malformed JSON", async () => {
    const t = createTestApp();
    const empty = await request(t.app).post("/api/routes").send({ name: "", checkpoints: sampleCheckpoints });
    expect(empty.status).toBe(422);
    expect(empty.body.error.fields.map((f: { field: string }) => f.field)).toContain("name");
    const few = await request(t.app)
      .post("/api/routes")
      .send({ name: "x", checkpoints: sampleCheckpoints.slice(0, 1) });
    expect(few.status).toBe(422);
    const malformed = await request(t.app)
      .post("/api/routes")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(malformed.status).toBe(422);
    expect(malformed.body.error.code).toBe("VALIDATION_ERROR");
    expect(rowCounts(t.raw).routes).toBe(0);
  });

  it("returns 422 for a checkpoint without a landmark cue", async () => {
    const t = createTestApp();
    const bad = [{ ...sampleCheckpoints[0], landmarkCues: [] }, sampleCheckpoints[1]];
    const res = await request(t.app).post("/api/routes").send({ name: "x", checkpoints: bad });
    expect(res.status).toBe(422);
  });
});

describe("publish gate: blank landmark cue", () => {
  it("returns 422 MISSING_LANDMARK_CUES for a whitespace-only cue, and writes nothing", async () => {
    const t = createTestApp();
    const first = sampleCheckpoints[0]!;
    const blank = [{ ...first, landmarkCues: [{ ...first.landmarkCues[0]!, description: "   " }] }, sampleCheckpoints[1]];
    const before = rowCounts(t.raw);
    const res = await request(t.app).post("/api/routes").send({ name: "x", checkpoints: blank });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain("MISSING_LANDMARK_CUES");
    expect(res.body.error.fields[0]).toMatchObject({ field: "checkpoints.0" });
    expect(rowCounts(t.raw)).toEqual(before);
  });
});

describe("authorization: 403 for every kind of bad token", () => {
  type Spec = { method: "get" | "post" | "patch" | "delete"; url: string; body?: object };
  type Entry = readonly [string, (r: string) => Spec];
  const author: Entry[] = [
    ["GET reports", (r: string) => ({ method: "get", url: `/api/routes/${r}/reports` })],
    ["PATCH report", (r: string) => ({ method: "patch", url: `/api/routes/${r}/reports/${uuid(1)}`, body: { status: "RESOLVED" } })],
    ["POST publish", (r: string) => ({ method: "post", url: `/api/routes/${r}/publish`, body: { checkpoints: sampleCheckpointsV2 } })],
    ["POST versions", (r: string) => ({ method: "post", url: `/api/routes/${r}/versions`, body: { checkpoints: sampleCheckpointsV2 } })],
    ["POST rotate", (r: string) => ({ method: "post", url: `/api/routes/${r}/tokens/rotate`, body: {} })],
    ["DELETE route", (r: string) => ({ method: "delete", url: `/api/routes/${r}` })],
  ];
  const recipientOnly: Entry[] = [
    ["POST report", (r: string) => ({ method: "post", url: `/api/routes/${r}/reports`, body: { checkpointIndex: 0, type: "BLOCKED_PATH" } })],
  ];
  const readEndpoint: Entry = ["GET route", (r: string) => ({ method: "get", url: `/api/routes/${r}` })];

  const call = (t: ReturnType<typeof createTestApp>, spec: Spec, token: string | null) => {
    let req = request(t.app)[spec.method](spec.url);
    if (token) req = req.set(bearer(token));
    return spec.body ? req.send(spec.body) : req;
  };

  it("recipient tokens cannot call any author endpoint", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const before = rowCounts(t.raw);
    for (const [name, make] of author) {
      const res = await call(t, make(r.routeId), r.recipient);
      expect(res.status, name).toBe(403);
      expect(res.body.error).toMatchObject({ code: "FORBIDDEN", message: FORBIDDEN_MESSAGE });
    }
    expect(rowCounts(t.raw)).toEqual(before);
    // The route is untouched: still published and readable.
    expect((await call(t, readEndpoint[1](r.routeId), r.recipient)).status).toBe(200);
  });

  it("author tokens cannot submit reports", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    for (const [name, make] of recipientOnly) {
      expect((await call(t, make(r.routeId), r.author)).status, name).toBe(403);
    }
    expect(rowCounts(t.raw).reports).toBe(0);
  });

  it("missing, malformed and unknown tokens get the same 403 on every endpoint", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const unknown = "A".repeat(43);
    const all = [...author, ...recipientOnly, readEndpoint];
    const bodies = new Set<string>();
    for (const [name, make] of all) {
      for (const token of [null, "short", unknown]) {
        const res = await call(t, make(r.routeId), token);
        expect(res.status, `${name} ${token}`).toBe(403);
        bodies.add(JSON.stringify(res.body));
      }
    }
    expect(bodies.size).toBe(1);
  });

  it("a token for another route is rejected, and an unknown route id looks identical", async () => {
    const t = createTestApp();
    const a = await createRoute(t);
    const b = await createRoute(t, sampleCheckpointsV2, "Other road");
    const results = new Set<string>();
    for (const [name, make] of [...author, ...recipientOnly, readEndpoint]) {
      const token = name === "POST report" ? b.recipient : b.author;
      const other = await call(t, make(a.routeId), token);
      expect(other.status, `${name} other-route`).toBe(403);
      const missing = await call(t, make(UNKNOWN_ROUTE), token);
      expect(missing.status, `${name} unknown-route`).toBe(403);
      results.add(JSON.stringify(other.body));
      results.add(JSON.stringify(missing.body));
    }
    expect(results.size).toBe(1);
  });

  it("an expired token gets 403 exactly at its expiry instant, a live one still works", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const expiresAt = new Date(Date.parse("2025-01-01T00:00:00.000Z") + 60_000).toISOString();
    const rotated = await request(t.app)
      .post(`/api/routes/${r.routeId}/tokens/rotate`)
      .set(bearer(r.author))
      .send({ expiresAt });
    expect(rotated.status).toBe(200);
    const token = tokenFromShareUrl(rotated.body.shareUrl);
    // The earlier recipient token stopped working at rotation.
    expect((await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(r.recipient))).status).toBe(403);
    t.advance(59_999);
    expect((await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(token))).status).toBe(200);
    t.advance(1);
    const expired = await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(token));
    expect(expired.status).toBe(403);
    expect(expired.body.error.message).toBe(FORBIDDEN_MESSAGE);
    expect((await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(r.author))).status).toBe(200);
  });

  it("does not echo a presented token in error bodies", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const res = await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer("B".repeat(43)));
    expect(JSON.stringify(res.body)).not.toContain("B".repeat(43));
  });
});

describe("404 handling", () => {
  it("returns 404 for an unknown or foreign report id under the caller's own route, and unknown paths", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const other = await createRoute(t, sampleCheckpointsV2, "Other");
    const made = await request(t.app)
      .post(`/api/routes/${other.routeId}/reports`)
      .set(bearer(other.recipient))
      .send({ checkpointIndex: 0, type: "BLOCKED_PATH" });
    const patch = (reportId: string) =>
      request(t.app)
        .patch(`/api/routes/${r.routeId}/reports/${reportId}`)
        .set(bearer(r.author))
        .send({ status: "RESOLVED" });
    expect((await patch(uuid(4242))).status).toBe(404);
    expect((await patch(made.body.reportId)).status).toBe(404);
    expect((await request(t.app).get("/api/nothing-here")).status).toBe(404);
    // The foreign report is untouched.
    const list = await request(t.app).get(`/api/routes/${other.routeId}/reports`).set(bearer(other.author));
    expect(list.body.reports[0].status).toBe("OPEN");
  });
});

describe("report endpoint validation", () => {
  it("rejects invalid bodies, a missing justification on dismissal, and bad checkpoint or version", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const post = (body: object, headers: Record<string, string> = {}) =>
      request(t.app).post(`/api/routes/${r.routeId}/reports`).set(bearer(r.recipient)).set(headers).send(body);
    expect((await post({ checkpointIndex: -1, type: "BLOCKED_PATH" })).status).toBe(422);
    expect((await post({ checkpointIndex: 0, type: "NOPE" })).status).toBe(422);
    expect((await post({ checkpointIndex: 0, type: "BLOCKED_PATH", note: "x".repeat(1001) })).status).toBe(422);
    expect((await post({ checkpointIndex: 5, type: "BLOCKED_PATH" })).status).toBe(422);
    expect((await post({ checkpointIndex: 0, type: "BLOCKED_PATH", routeVersion: 0 })).status).toBe(422);
    expect((await post({ checkpointIndex: 0, type: "BLOCKED_PATH", routeVersion: 9 })).status).toBe(422);
    expect((await post({ checkpointIndex: 0, type: "BLOCKED_PATH" }, { "X-Route-Version": "abc" })).status).toBe(422);
    expect(rowCounts(t.raw).reports).toBe(0);

    const made = await post({ checkpointIndex: 0, type: "BLOCKED_PATH" });
    expect(made.status).toBe(201);
    const patch = (body: object) =>
      request(t.app).patch(`/api/routes/${r.routeId}/reports/${made.body.reportId}`).set(bearer(r.author)).send(body);
    const noReason = await patch({ status: "DISMISSED" });
    expect(noReason.status).toBe(422);
    expect(noReason.body.error.fields[0].field).toBe("justification");
    expect((await patch({ status: "DISMISSED", justification: "ab" })).status).toBe(422);
    expect((await patch({ status: "DISMISSED", justification: "x".repeat(501) })).status).toBe(422);
    expect((await patch({ status: "BOGUS" })).status).toBe(422);
    const ok = await patch({ status: "DISMISSED", justification: "abc" });
    expect(ok.status).toBe(200);
    expect(ok.body.report).toMatchObject({ status: "DISMISSED", justification: "abc" });
  });
});

describe("end-to-end author and traveler flow", () => {
  it("compile, create, retrieve, report, dismiss, publish, supersede, retrieve, revoke", async () => {
    const t = createTestApp();

    // Compile (no token needed).
    const compiled = await request(t.app).post("/api/compile").send({ text: DIRECTIONS });
    expect(compiled.status).toBe(200);

    // Create.
    const created = await request(t.app).post("/api/routes").send({ name: "Market road", checkpoints: sampleCheckpoints });
    expect(created.status).toBe(201);
    const routeId = created.body.routeId as string;
    const author = created.body.token as string;
    const recipient = tokenFromShareUrl(created.body.shareUrl);
    expect(recipient).not.toBe(author);

    // Retrieve: the recipient and author contexts are separate tokens for the same snapshot.
    const asRecipient = await request(t.app).get(`/api/routes/${routeId}`).set(bearer(recipient));
    expect(asRecipient.status).toBe(200);
    expect(RouteSnapshotResponseSchema.safeParse(asRecipient.body).success).toBe(true);
    expect(asRecipient.body.route).toMatchObject({ id: routeId, version: 1, status: "PUBLISHED" });
    expect(Object.keys(asRecipient.body).sort()).toEqual(["revision", "route"]);
    expect(JSON.stringify(asRecipient.body)).not.toContain(author);
    const asAuthor = await request(t.app).get(`/api/routes/${routeId}`).set(bearer(author));
    expect(asAuthor.status).toBe(200);
    expect(asAuthor.body.route.checkpoints).toEqual(asRecipient.body.route.checkpoints);

    // Report (recipient), twice: deduplicated into one row with count 2.
    const body = { checkpointIndex: 1, type: "MISSING_LANDMARK", note: "Kiosk is gone" };
    const first = await request(t.app).post(`/api/routes/${routeId}/reports`).set(bearer(recipient)).send(body);
    expect(first.status).toBe(201);
    const again = await request(t.app).post(`/api/routes/${routeId}/reports`).set(bearer(recipient)).send(body);
    expect(again.status).toBe(200);
    expect(again.body.reportId).toBe(first.body.reportId);
    const other = await request(t.app)
      .post(`/api/routes/${routeId}/reports`)
      .set(bearer(recipient))
      .send({ checkpointIndex: 0, type: "CHANGED_LANDMARK" });
    expect(other.status).toBe(201);

    // List (author). Reporter ids are never exposed.
    const list = await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
    expect(list.status).toBe(200);
    expect(ReportsResponseSchema.safeParse(list.body).success).toBe(true);
    expect(list.body.reports).toHaveLength(2);
    expect(JSON.stringify(list.body)).not.toMatch(/reporter/i);
    const byId = (id: string, rs: { id: string }[]) => rs.find((x) => x.id === id);
    expect(byId(first.body.reportId, list.body.reports)).toMatchObject({
      occurrenceCount: 2,
      status: "OPEN",
      routeVersion: 1,
      note: "Kiosk is gone",
    });

    // Dismiss one with a justification.
    const dismissed = await request(t.app)
      .patch(`/api/routes/${routeId}/reports/${other.body.reportId}`)
      .set(bearer(author))
      .send({ status: "DISMISSED", justification: "Landmark is still there" });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.report).toMatchObject({ status: "DISMISSED", justification: "Landmark is still there" });
    expect((t.raw.prepare("SELECT pending_reports FROM routes WHERE id = ?").get(routeId) as { pending_reports: number }).pending_reports).toBe(1);

    // Publish version 2 through the author endpoint.
    const published = await request(t.app)
      .post(`/api/routes/${routeId}/publish`)
      .set(bearer(author))
      .send({ checkpoints: sampleCheckpointsV2 });
    expect(published.status).toBe(200);
    expect(published.body.version).toBe(2);
    const newRecipient = tokenFromShareUrl(published.body.shareUrl);

    // Old open report is superseded; the dismissed one stays dismissed.
    const afterPublish = await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
    expect(byId(first.body.reportId, afterPublish.body.reports)).toMatchObject({ status: "SUPERSEDED" });
    expect(byId(other.body.reportId, afterPublish.body.reports)).toMatchObject({ status: "DISMISSED" });
    expect((t.raw.prepare("SELECT pending_reports FROM routes WHERE id = ?").get(routeId) as { pending_reports: number }).pending_reports).toBe(0);

    // Retrieval now shows the new version, for the old and the new share token.
    for (const token of [recipient, newRecipient]) {
      const res = await request(t.app).get(`/api/routes/${routeId}`).set(bearer(token));
      expect(res.status).toBe(200);
      expect(res.body.route.version).toBe(2);
      expect(res.body.route.checkpoints).toHaveLength(3);
    }

    // A late report against version 1 is stored as SUPERSEDED, one against the current version is OPEN.
    const late = await request(t.app)
      .post(`/api/routes/${routeId}/reports`)
      .set(bearer(recipient))
      .send({ checkpointIndex: 0, type: "BLOCKED_PATH", routeVersion: 1 });
    expect(late.status).toBe(201);
    const current = await request(t.app)
      .post(`/api/routes/${routeId}/reports`)
      .set(bearer(recipient))
      .send({ checkpointIndex: 2, type: "BLOCKED_PATH" });
    const lateViaHeader = await request(t.app)
      .post(`/api/routes/${routeId}/reports`)
      .set(bearer(recipient))
      .set("X-Route-Version", "1")
      .send({ checkpointIndex: 1, type: "BLOCKED_PATH" });
    const finalList = await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
    expect(byId(late.body.reportId, finalList.body.reports)).toMatchObject({ routeVersion: 1, status: "SUPERSEDED" });
    expect(byId(lateViaHeader.body.reportId, finalList.body.reports)).toMatchObject({ routeVersion: 1, status: "SUPERSEDED" });
    expect(byId(current.body.reportId, finalList.body.reports)).toMatchObject({ routeVersion: 2, status: "OPEN" });

    // Revoke: every token for the route is rejected, on every endpoint.
    const revoked = await request(t.app).delete(`/api/routes/${routeId}`).set(bearer(author));
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ routeId, status: "REVOKED" });
    for (const token of [author, recipient, newRecipient]) {
      expect((await request(t.app).get(`/api/routes/${routeId}`).set(bearer(token))).status).toBe(403);
      expect((await request(t.app).get(`/api/routes/${routeId}/reports`).set(bearer(token))).status).toBe(403);
      expect(
        (await request(t.app).post(`/api/routes/${routeId}/reports`).set(bearer(token)).send({ checkpointIndex: 0, type: "BLOCKED_PATH" }))
          .status,
      ).toBe(403);
      expect(
        (await request(t.app).post(`/api/routes/${routeId}/publish`).set(bearer(token)).send({ checkpoints: sampleCheckpointsV2 })).status,
      ).toBe(403);
      expect((await request(t.app).post(`/api/routes/${routeId}/tokens/rotate`).set(bearer(token)).send({})).status).toBe(403);
      expect((await request(t.app).delete(`/api/routes/${routeId}`).set(bearer(token))).status).toBe(403);
    }
  });

  it("publish through /versions behaves the same, bumps the version, and rejects a stale If-Match with 409", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const stale = await request(t.app)
      .post(`/api/routes/${r.routeId}/versions`)
      .set(bearer(r.author))
      .set("If-Match", '"99"')
      .send({ checkpoints: sampleCheckpointsV2 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("CONFLICT");
    const ok = await request(t.app)
      .post(`/api/routes/${r.routeId}/versions`)
      .set(bearer(r.author))
      .set("If-Match", '"1"')
      .send({ checkpoints: sampleCheckpointsV2 });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
    expect(rowCounts(t.raw).route_versions).toBe(2);
  });

  it("rotating the share token invalidates the earlier recipient token within the same request cycle", async () => {
    const t = createTestApp();
    const r = await createRoute(t);
    const rotated = await request(t.app).post(`/api/routes/${r.routeId}/tokens/rotate`).set(bearer(r.author)).send({});
    expect(rotated.status).toBe(200);
    const fresh = tokenFromShareUrl(rotated.body.shareUrl);
    expect((await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(r.recipient))).status).toBe(403);
    expect((await request(t.app).get(`/api/routes/${r.routeId}`).set(bearer(fresh))).status).toBe(200);
  });
});
