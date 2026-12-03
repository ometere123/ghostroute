import type { Checkpoint } from "@ghostroute/core";
import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { createLogger } from "../logger";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const checkpoints: Checkpoint[] = [
  { id: uuid(1), instruction: "Start at the blue gate", landmarkCues: [{ id: uuid(2), description: "Blue gate" }] },
  { id: uuid(3), instruction: "Turn left at the kiosk", landmarkCues: [{ id: uuid(4), description: "Kiosk" }] },
];

async function setup() {
  const raw = createDatabase(":memory:");
  const { app } = createApp({
    db: raw,
    logger: createLogger(() => {}),
    rateLimits: { general: 1_000_000, reports: 1_000_000 },
    webOrigin: "https://app.example.test",
  });
  const created = await request(app).post("/api/routes").send({ name: "Market road", checkpoints });
  const recipient = new URL(created.body.shareUrl).searchParams.get("token") as string;
  return { app, raw, routeId: created.body.routeId as string, author: created.body.token as string, recipient };
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe("report endpoints", () => {
  it("creates, dedups, lists and updates reports", async () => {
    const { app, routeId, author, recipient } = await setup();
    const body = { checkpointIndex: 1, type: "MISSING_LANDMARK", note: "Kiosk is gone" };
    const first = await request(app).post(`/api/routes/${routeId}/reports`).set(bearer(recipient)).send(body);
    expect(first.status).toBe(201);
    const second = await request(app).post(`/api/routes/${routeId}/reports`).set(bearer(recipient)).send(body);
    expect(second.status).toBe(200);
    expect(second.body.reportId).toBe(first.body.reportId);

    const list = await request(app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
    expect(list.status).toBe(200);
    expect(list.body.reports).toHaveLength(1);
    expect(list.body.reports[0]).toMatchObject({ occurrenceCount: 2, status: "OPEN", routeVersion: 1 });

    const patched = await request(app)
      .patch(`/api/routes/${routeId}/reports/${first.body.reportId}`)
      .set(bearer(author))
      .send({ status: "RESOLVED" });
    expect(patched.status).toBe(200);
    expect(patched.body.report.status).toBe("RESOLVED");
  });

  it("marks the route as having pending reports", async () => {
    const { app, raw, routeId, recipient } = await setup();
    await request(app)
      .post(`/api/routes/${routeId}/reports`)
      .set(bearer(recipient))
      .send({ checkpointIndex: 0, type: "BLOCKED_PATH" });
    const row = raw.prepare("SELECT pending_reports, revision FROM routes WHERE id = ?").get(routeId) as {
      pending_reports: number;
      revision: number;
    };
    expect(row.pending_reports).toBe(1);
    expect(row.revision).toBe(1);
  });

  it("returns 403 for wrong token type or missing token, and 422 for bad bodies and indexes", async () => {
    const { app, routeId, author, recipient } = await setup();
    const url = `/api/routes/${routeId}/reports`;
    const ok = { checkpointIndex: 0, type: "BLOCKED_PATH" };
    expect((await request(app).post(url).set(bearer(author)).send(ok)).status).toBe(403);
    expect((await request(app).post(url).send(ok)).status).toBe(403);
    expect((await request(app).get(url).set(bearer(recipient))).status).toBe(403);
    expect((await request(app).post(url).set(bearer(recipient)).send({ type: "NOPE" })).status).toBe(422);
    const outOfRange = await request(app)
      .post(url)
      .set(bearer(recipient))
      .send({ checkpointIndex: 2, type: "BLOCKED_PATH" });
    expect(outOfRange.status).toBe(422);
    expect(outOfRange.body.error.fields[0].field).toBe("checkpointIndex");
    const badVersion = await request(app)
      .post(url)
      .set(bearer(recipient))
      .set("X-Route-Version", "7")
      .send(ok);
    expect(badVersion.status).toBe(422);
  });

  it("returns 404 for a report that belongs to a different route", async () => {
    const a = await setup();
    const made = await request(a.app)
      .post(`/api/routes/${a.routeId}/reports`)
      .set(bearer(a.recipient))
      .send({ checkpointIndex: 0, type: "BLOCKED_PATH" });
    // A second route in the same app and database.
    const other = await request(a.app).post("/api/routes").send({ name: "Other", checkpoints });
    const otherAuthor = other.body.token as string;
    const res = await request(a.app)
      .patch(`/api/routes/${other.body.routeId}/reports/${made.body.reportId}`)
      .set(bearer(otherAuthor))
      .send({ status: "RESOLVED" });
    expect(res.status).toBe(404);
  });

  it("replays an idempotency key without changing the count", async () => {
    const { app, routeId, author, recipient } = await setup();
    const send = () =>
      request(app)
        .post(`/api/routes/${routeId}/reports`)
        .set(bearer(recipient))
        .set("Idempotency-Key", "11111111-2222-4333-8444-555555555555")
        .send({ checkpointIndex: 0, type: "CHANGED_LANDMARK" });
    const first = await send();
    const replay = await send();
    expect(replay.body.reportId).toBe(first.body.reportId);
    const list = await request(app).get(`/api/routes/${routeId}/reports`).set(bearer(author));
    expect(list.body.reports[0].occurrenceCount).toBe(1);
  });
});
