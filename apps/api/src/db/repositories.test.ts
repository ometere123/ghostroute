import { beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "./client";
import type { Database } from "./database";
import {
  findDuplicateReport,
  getReport,
  incrementOccurrence,
  insertReport,
  markAuthorNotified,
  supersedeOpenReports,
  updateReportStatus,
} from "./reports";
import {
  createRoute,
  getCurrentRouteVersion,
  getLatestVersionNumber,
  getRoute,
  getRouteVersion,
  listRouteVersions,
  publishRouteVersion,
  updateRoute,
} from "./routes";
import { createSqliteDatabase } from "./sqliteAdapter";
import { findTokenByHash, insertToken, revokeAllTokensForRoute, rotateToken } from "./tokens";

const T0 = "2025-01-01T00:00:00.000Z";
const hoursAfter = (h: number) => new Date(Date.parse(T0) + h * 3600_000).toISOString();

let db: Database;

beforeEach(async () => {
  db = createSqliteDatabase(createDatabase(":memory:"));
  await createRoute(db, { id: "r1", authorTokenHash: "h", now: T0 });
});

describe("routes repository", () => {
  it("creates a DRAFT route at revision 1 and returns null for unknown ids", async () => {
    const r = await getRoute(db, "r1");
    expect(r).toMatchObject({ status: "DRAFT", current_version: 0, revision: 1 });
    expect(await getRoute(db, "nope")).toBeNull();
  });

  it("updates status and bumps revision; honours expectedRevision", async () => {
    expect(await updateRoute(db, "r1", { status: "PUBLISHED", now: hoursAfter(1), expectedRevision: 1 })).toBe(true);
    expect(await updateRoute(db, "r1", { status: "REVOKED", now: hoursAfter(2), expectedRevision: 1 })).toBe(false);
    expect(await getRoute(db, "r1")).toMatchObject({ status: "PUBLISHED", revision: 2 });
  });

  it("publishes monotonic versions, superseding the previous one", async () => {
    expect(await getLatestVersionNumber(db, "r1")).toBe(0);
    const v1 = await publishRouteVersion(db, { routeId: "r1", versionId: "v1", payload: '{"a":1}', now: T0 });
    const v2 = await publishRouteVersion(db, { routeId: "r1", versionId: "v2", payload: '{"a":2}', now: hoursAfter(1) });
    expect([v1.version_number, v2.version_number]).toEqual([1, 2]);
    expect((await getRouteVersion(db, "r1", 1))?.status).toBe("SUPERSEDED");
    expect((await getCurrentRouteVersion(db, "r1"))?.id).toBe("v2");
    expect((await getRoute(db, "r1"))?.current_version).toBe(2);
    expect((await listRouteVersions(db, "r1")).map((v) => v.version_number)).toEqual([1, 2]);
  });

  it("keeps payload of superseded versions unchanged", async () => {
    await publishRouteVersion(db, { routeId: "r1", versionId: "v1", payload: '{"a":1}', now: T0 });
    await publishRouteVersion(db, { routeId: "r1", versionId: "v2", payload: '{"a":2}', now: T0 });
    expect((await getRouteVersion(db, "r1", 1))?.payload).toBe('{"a":1}');
  });

  it("rolls back the whole batch when a statement fails", async () => {
    await publishRouteVersion(db, { routeId: "r1", versionId: "v1", payload: "{}", now: T0 });
    // Duplicate version id makes the INSERT fail after the supersede statement ran.
    await expect(publishRouteVersion(db, { routeId: "r1", versionId: "v1", payload: "{}", now: T0 })).rejects.toThrow();
    expect((await getCurrentRouteVersion(db, "r1"))?.id).toBe("v1");
    expect((await getRoute(db, "r1"))?.current_version).toBe(1);
  });
});

describe("tokens repository", () => {
  const base = { routeId: "r1", capabilityType: "RECIPIENT" as const, now: T0 };

  it("inserts and finds by hash with the route status", async () => {
    await insertToken(db, { ...base, id: "t1", tokenHash: "hash1", expiresAt: hoursAfter(5) });
    expect(await findTokenByHash(db, "hash1")).toMatchObject({
      id: "t1",
      route_id: "r1",
      route_status: "DRAFT",
      expires_at: hoursAfter(5),
      revoked_at: null,
    });
    expect(await findTokenByHash(db, "missing")).toBeNull();
  });

  it("rejects a duplicate token hash", async () => {
    await insertToken(db, { ...base, id: "t1", tokenHash: "dup" });
    await expect(insertToken(db, { ...base, id: "t2", tokenHash: "dup" })).rejects.toThrow();
  });

  it("revokes all tokens for a route and counts them", async () => {
    await insertToken(db, { ...base, id: "t1", tokenHash: "a" });
    await insertToken(db, { ...base, id: "t2", tokenHash: "b", capabilityType: "AUTHOR" });
    expect(await revokeAllTokensForRoute(db, "r1", hoursAfter(1))).toBe(2);
    expect((await findTokenByHash(db, "a"))?.revoked_at).toBe(hoursAfter(1));
    expect(await revokeAllTokensForRoute(db, "r1", hoursAfter(2))).toBe(0);
  });

  it("rotation revokes earlier tokens of the same type only and activates the new one", async () => {
    await insertToken(db, { ...base, id: "t1", tokenHash: "old" });
    await insertToken(db, { ...base, id: "t2", tokenHash: "author", capabilityType: "AUTHOR" });
    await rotateToken(db, { ...base, id: "t3", tokenHash: "new", now: hoursAfter(1) });
    expect((await findTokenByHash(db, "old"))?.revoked_at).toBe(hoursAfter(1));
    expect((await findTokenByHash(db, "author"))?.revoked_at).toBeNull();
    expect((await findTokenByHash(db, "new"))?.revoked_at).toBeNull();
  });

  it("rotation is atomic: a failing insert leaves earlier tokens active", async () => {
    await insertToken(db, { ...base, id: "t1", tokenHash: "old" });
    await expect(rotateToken(db, { ...base, id: "t2", tokenHash: "old", now: hoursAfter(1) })).rejects.toThrow();
    expect((await findTokenByHash(db, "old"))?.revoked_at).toBeNull();
  });
});

describe("reports repository", () => {
  const key = { routeId: "r1", routeVersion: 1, checkpointIndex: 0, reportType: "MISSING_LANDMARK" as const };
  const add = (id: string, now = T0, reporterId = "rep-1") => insertReport(db, { ...key, id, now, reporterId });

  it("inserts an OPEN report with count 1 and the reporter id", async () => {
    await add("p1");
    const r = await getReport(db, "p1");
    expect(r).toMatchObject({ status: "OPEN", occurrence_count: 1, author_notified_at: null });
    expect(JSON.parse(r!.reporter_ids)).toEqual(["rep-1"]);
  });

  it("finds a duplicate inside 48 h, not outside, and not for other keys", async () => {
    await add("p1");
    expect((await findDuplicateReport(db, { ...key, now: hoursAfter(47) }))?.id).toBe("p1");
    expect((await findDuplicateReport(db, { ...key, now: hoursAfter(48) }))?.id).toBe("p1");
    expect(await findDuplicateReport(db, { ...key, now: hoursAfter(49) })).toBeNull();
    expect(await findDuplicateReport(db, { ...key, checkpointIndex: 1, now: hoursAfter(1) })).toBeNull();
    expect(await findDuplicateReport(db, { ...key, reportType: "BLOCKED_PATH", now: hoursAfter(1) })).toBeNull();
    expect(await findDuplicateReport(db, { ...key, routeVersion: 2, now: hoursAfter(1) })).toBeNull();
  });

  it("increments occurrence count and appends reporter ids", async () => {
    await add("p1");
    await incrementOccurrence(db, "p1", hoursAfter(1), "rep-2");
    const r = await incrementOccurrence(db, "p1", hoursAfter(2));
    expect(r?.occurrence_count).toBe(3);
    expect(JSON.parse(r!.reporter_ids)).toEqual(["rep-1", "rep-2"]);
    expect(r?.updated_at).toBe(hoursAfter(2));
    expect(await incrementOccurrence(db, "missing", T0)).toBeNull();
  });

  it("does not match resolved reports as duplicates; status update is scoped to the route", async () => {
    await add("p1");
    expect(await updateReportStatus(db, "other", "p1", "RESOLVED", T0)).toBe(false);
    expect(await updateReportStatus(db, "r1", "p1", "RESOLVED", hoursAfter(1))).toBe(true);
    expect(await findDuplicateReport(db, { ...key, now: hoursAfter(2) })).toBeNull();
  });

  it("marks the author notified exactly once", async () => {
    await add("p1");
    expect(await markAuthorNotified(db, "p1", T0)).toBe(true);
    expect(await markAuthorNotified(db, "p1", hoursAfter(1))).toBe(false);
  });

  it("supersedes only open reports of lower versions", async () => {
    await add("p1");
    await insertReport(db, { ...key, routeVersion: 2, id: "p2", now: T0 });
    expect(await supersedeOpenReports(db, "r1", 2, hoursAfter(1))).toBe(1);
    expect((await getReport(db, "p1"))?.status).toBe("SUPERSEDED");
    expect((await getReport(db, "p2"))?.status).toBe("OPEN");
  });
});
