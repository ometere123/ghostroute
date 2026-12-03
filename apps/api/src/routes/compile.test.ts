import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import { CompileResponseSchema } from "@ghostroute/core";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { createLogger } from "../logger";

function setup() {
  const { app } = createApp({ db: createDatabase(":memory:"), logger: createLogger(() => {}) });
  return app;
}

const DIRECTIONS =
  "From the junction, turn left at the blue gate. Then walk past the kiosk with the red umbrella. " +
  "Turn right at the big mango tree and stop at the green door.";

describe("POST /api/compile", () => {
  it("returns 200 with a non-empty draft that passes the response schema", async () => {
    const res = await request(setup()).post("/api/compile").send({ text: DIRECTIONS });
    expect(res.status).toBe(200);
    expect(CompileResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.draft.checkpoints.length).toBeGreaterThan(0);
  });

  it("returns 422 with per-field errors for text shorter than 10 characters", async () => {
    const res = await request(setup()).post("/api/compile").send({ text: "123456789" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.fields[0].field).toBe("text");
  });

  it("accepts exactly 10 and 10000 characters, rejects 10001", async () => {
    const app = setup();
    expect((await request(app).post("/api/compile").send({ text: "a".repeat(10) })).status).toBe(200);
    expect((await request(app).post("/api/compile").send({ text: "a".repeat(10_000) })).status).toBe(200);
    const res = await request(app).post("/api/compile").send({ text: "a".repeat(10_001) });
    expect(res.status).toBe(422);
    expect(res.body.error.fields[0].field).toBe("text");
  });

  it("returns 422 when the body is missing", async () => {
    const res = await request(setup()).post("/api/compile");
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("applies the compile rate limiter", async () => {
    const { app } = createApp({
      db: createDatabase(":memory:"),
      logger: createLogger(() => {}),
      rateLimits: { compile: 1 },
    });
    expect((await request(app).post("/api/compile").send({ text: DIRECTIONS })).status).toBe(200);
    expect((await request(app).post("/api/compile").send({ text: DIRECTIONS })).status).toBe(429);
  });
});

describe("GET /api/health", () => {
  it("returns 200 { status: 'ok' }", async () => {
    const res = await request(setup()).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});
