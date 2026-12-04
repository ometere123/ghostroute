// Property 48: Author-secret replay recovery
// **Validates: Requirements 11.2, 11.3, 11.4, 11.7, 11.8, 11.9, 15.2**
import { createHash, randomBytes } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bearer, createTestApp, request, sampleCheckpoints } from "../routes/testkit";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const keyArb = fc.stringMatching(/^[A-Za-z0-9._~-]{8,64}$/);

describe("author-secret create/replay", () => {
  it("Property 48: same key + hash replays 200 with same routeId; other hash 403; no plaintext stored", async () => {
    await fc.assert(
      fc.asyncProperty(keyArb, fc.nat(1000), async (key, _n) => {
        const t = createTestApp();
        const s1 = secret();
        const s2 = secret();
        const h1 = sha256(s1);
        const body = { name: "Market road", checkpoints: sampleCheckpoints, authorTokenHash: h1 };

        const first = await request(t.app).post("/api/routes").set("Idempotency-Key", key).send(body);
        expect(first.status).toBe(201);
        expect(first.body.token).toBeUndefined();
        expect(first.body.authorTokenHash).toBe(h1);
        expect(typeof first.body.shareUrl).toBe("string");

        const replay = await request(t.app).post("/api/routes").set("Idempotency-Key", key).send(body);
        expect(replay.status).toBe(200);
        expect(replay.body).toEqual({ routeId: first.body.routeId, version: 1, authorTokenHash: h1 });

        const other = await request(t.app)
          .post("/api/routes")
          .set("Idempotency-Key", key)
          .send({ ...body, authorTokenHash: sha256(s2) });
        expect(other.status).toBe(403);
        const noHash = await request(t.app)
          .post("/api/routes")
          .set("Idempotency-Key", key)
          .send({ name: body.name, checkpoints: body.checkpoints });
        expect(noHash.status).toBe(403);

        // Stored hash verifies the client's secret, and the secret authorizes as AUTHOR.
        const stored = t.raw
          .prepare("SELECT token_hash FROM capability_tokens WHERE route_id = ? AND capability_type = 'AUTHOR'")
          .all(first.body.routeId) as { token_hash: string }[];
        expect(stored).toHaveLength(1);
        expect(stored[0]?.token_hash).toBe(sha256(s1));
        expect(s1).toHaveLength(43);
        const read = await request(t.app).get(`/api/routes/${first.body.routeId}`).set(bearer(s1));
        expect(read.status).toBe(200);

        // No plaintext secret in any table.
        for (const table of ["routes", "route_versions", "capability_tokens", "reports", "idempotency_keys"]) {
          const dump = JSON.stringify(t.raw.prepare(`SELECT * FROM ${table}`).all());
          expect(dump).not.toContain(s1);
        }
        const idem = t.raw.prepare("SELECT author_token_hash FROM idempotency_keys").all() as {
          author_token_hash: string;
        }[];
        expect(idem.map((r) => r.author_token_hash)).toEqual([h1]);
        // Exactly one route was created.
        expect((t.raw.prepare("SELECT COUNT(*) AS n FROM routes").get() as { n: number }).n).toBe(1);
      }),
      { numRuns: 100 },
    );
  });

  it("concurrent same-key requests create exactly one route", async () => {
    const t = createTestApp();
    const h = sha256(secret());
    const body = { name: "Market road", checkpoints: sampleCheckpoints, authorTokenHash: h };
    const res = await Promise.all(
      Array.from({ length: 5 }, () => request(t.app).post("/api/routes").set("Idempotency-Key", "concurrent-key-1").send(body)),
    );
    expect(res.every((r) => r.status === 201 || r.status === 200)).toBe(true);
    expect(new Set(res.map((r) => r.body.routeId)).size).toBe(1);
    expect((t.raw.prepare("SELECT COUNT(*) AS n FROM routes").get() as { n: number }).n).toBe(1);
  });

  it("rejects a malformed hash with 422", async () => {
    const t = createTestApp();
    const res = await request(t.app)
      .post("/api/routes")
      .send({ name: "Market road", checkpoints: sampleCheckpoints, authorTokenHash: "ABC" });
    expect(res.status).toBe(422);
  });

  it("no-hash client keeps today's behaviour: token + shareUrl, 409 on replay, NULL hash, unchanged request hash", async () => {
    const t = createTestApp();
    const body = { name: "Market road", checkpoints: sampleCheckpoints };
    const first = await request(t.app).post("/api/routes").set("Idempotency-Key", "legacy-key-1").send(body);
    expect(first.status).toBe(201);
    expect(first.body.token).toHaveLength(43);
    // Byte-identical to the pre-change handler: same fields, same order, nothing added. Tokens are
    // random, so the expected bytes are rebuilt from the returned values in the old field order.
    const { routeId, token, shareUrl } = first.body as { routeId: string; token: string; shareUrl: string };
    expect(first.text).toBe(JSON.stringify({ routeId, version: 1, token, shareUrl }));
    expect(shareUrl).toBe(`https://app.example.test/route/${routeId}?token=${new URL(shareUrl).searchParams.get("token")}`);
    expect(first.headers.etag).toBe('"1"');
    const row = t.raw.prepare("SELECT * FROM idempotency_keys").get() as {
      request_hash: string;
      author_token_hash: string | null;
      response_body: string;
    };
    // Request hash is SHA-256 of the parsed body exactly as before the change.
    expect(row.request_hash).toBe(sha256(JSON.stringify(body)));
    expect(row.author_token_hash).toBeNull();
    expect(row.response_body).toBe(JSON.stringify({ routeId: first.body.routeId, version: 1 }));
    const replay = await request(t.app).post("/api/routes").set("Idempotency-Key", "legacy-key-1").send(body);
    expect(replay.status).toBe(409);
    expect(replay.body).toEqual({
      error: {
        code: "CONFLICT",
        message: `This request was already completed (route ${first.body.routeId}, version 1). Access tokens are shown only once and cannot be shown again.`,
        fields: [{ field: "routeId", message: first.body.routeId }],
      },
    });
  });
});
