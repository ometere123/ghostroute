import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDatabase } from "../db/client";
import { createSqliteDatabase } from "../db/sqliteAdapter";
import { createRoute } from "../db/routes";
import { findTokenByHash, insertToken } from "../db/tokens";
import { buildShareUrl, constantTimeEqual, generateCapabilityToken, hashToken } from "./token.service";

const URL_SAFE_43 = /^[A-Za-z0-9_-]{43}$/;

describe("token.service", () => {
  // Property 12: Capability token uniqueness and format
  // **Validates: Requirements 6.1, 6.2**
  it("Property 12: tokens are distinct, 43-char URL-safe base64, and only the SHA-256 hash is stored", async () => {
    const raw = createDatabase(":memory:");
    const db = createSqliteDatabase(raw);
    const now = "2025-01-01T00:00:00.000Z";
    await createRoute(db, { id: "route-p12", authorTokenHash: "n/a", now });
    let seq = 0;

    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 25 }), async (count) => {
        const tokens = Array.from({ length: count }, () => generateCapabilityToken());
        expect(new Set(tokens).size).toBe(count);
        for (const t of tokens) {
          expect(t).toMatch(URL_SAFE_43);
          const hash = await hashToken(t);
          expect(hash).toMatch(/^[0-9a-f]{64}$/);
          await insertToken(db, {
            id: `tok-${seq++}`,
            routeId: "route-p12",
            tokenHash: hash,
            capabilityType: "RECIPIENT",
            now,
          });
          const row = await findTokenByHash(db, hash);
          expect(row?.token_hash).toBe(hash);
        }
        const dump = JSON.stringify(raw.prepare("SELECT * FROM capability_tokens").all());
        for (const t of tokens) expect(dump.includes(t)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("hashes with the SHA-256 test vector for 'abc'", async () => {
    expect(await hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("constantTimeEqual compares equal, different, and different-length strings", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });

  it("buildShareUrl puts the token in the query and encodes the route id", () => {
    const token = generateCapabilityToken();
    const url = new URL(buildShareUrl("https://app.example", "r 1", token));
    expect(url.origin).toBe("https://app.example");
    expect(url.pathname).toBe("/route/r%201");
    expect(url.searchParams.get("token")).toBe(token);
  });
});
