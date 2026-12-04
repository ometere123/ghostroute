import { hashAnchoredCheckpoints, type Checkpoint } from "@ghostroute/core";
import { describe, expect, it } from "vitest";
import { convertAiOutput } from "../services/ai/aiConvert";
import { createTestApp, request, sampleCheckpoints, uuid } from "./testkit";

const at = { accuracyM: 10, capturedAt: "2025-01-01T00:00:00.000Z", source: "manual" as const };
const anchored = (provenance?: "unresolved" | "ai-extracted" | "provider"): Checkpoint[] =>
  sampleCheckpoints.map((c, i) => ({
    ...c,
    anchor: { lat: 6.5 + i / 100, lng: 3.3, ...at, ...(i === 0 && provenance ? { provenance } : {}) },
  }));
const path = (cps: Checkpoint[]) => ({
  mode: "walk" as const,
  distanceM: 10,
  durationS: 5,
  geometry: [
    { lat: 6.5, lng: 3.3 },
    { lat: 6.51, lng: 3.3 },
  ],
  computedFor: hashAnchoredCheckpoints(cps.map((c) => c.anchor)),
  provider: "geoapify" as const,
  savedBy: "author" as const,
  attribution: "Powered by Geoapify",
  computedAt: "2025-01-01T00:00:00.000Z",
});

describe("geo gate", () => {
  it("accepts a valid routedPath and returns it on the snapshot with savedBy author", async () => {
    const t = createTestApp();
    const cps = anchored();
    const res = await request(t.app).post("/api/routes").send({ name: "R", checkpoints: cps, routedPath: path(cps) });
    expect(res.status).toBe(201);
    const get = await request(t.app)
      .get(`/api/routes/${res.body.routeId as string}`)
      .set({ Authorization: `Bearer ${res.body.token as string}` });
    expect(get.body.route.routedPath.savedBy).toBe("author");
  });

  it("leaves routes without routedPath or provenance unchanged", async () => {
    const t = createTestApp();
    const res = await request(t.app).post("/api/routes").send({ name: "R", checkpoints: sampleCheckpoints });
    expect(res.status).toBe(201);
  });

  it("rejects a routedPath with more than the point cap or wrong provider (422)", async () => {
    const t = createTestApp();
    const cps = anchored();
    const res = await request(t.app)
      .post("/api/routes")
      .send({ name: "R", checkpoints: cps, routedPath: { ...path(cps), provider: "other" } });
    expect(res.status).toBe(422);
  });

  it("blocks an unresolved anchor without a clarification, allows it once resolved", async () => {
    const t = createTestApp();
    const cps = anchored("unresolved");
    const blocked = await request(t.app).post("/api/routes").send({ name: "R", checkpoints: cps });
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toContain("UNRESOLVED_QUESTIONS");
    const q = {
      id: uuid(900),
      text: "Is this the right place?",
      targetType: "CHECKPOINT" as const,
      targetId: cps[0]?.id,
      status: "RESOLVED" as const,
      answer: "Yes, confirmed",
    };
    const ok = await request(t.app).post("/api/routes").send({ name: "R", checkpoints: cps, clarificationQuestions: [q] });
    expect(ok.status).toBe(201);
  });

  it("discards AI-supplied coordinates and records the place as unresolved", () => {
    const text = "Start at the blue gate. Turn left at the kiosk.";
    const out = convertAiOutput(text, {
      steps: [
        {
          sourceText: "Start at the blue gate.",
          lat: 6.5,
          lng: 3.3,
          landmarks: [{ sourceText: "blue gate", confidence: "High", latitude: 1, longitude: 2 }],
        },
        { sourceText: "Turn left at the kiosk.", landmarks: [{ sourceText: "kiosk", confidence: "High" }] },
      ],
    });
    expect(out).not.toBeNull();
    const draft = out!.draft;
    expect(JSON.stringify(draft)).not.toMatch(/"anchor"|"lat"|"lng"|latitude/);
    const first = draft.checkpoints[0]!;
    expect(
      draft.clarificationQuestions.some((q) => q.targetId === first.id && q.status === "UNRESOLVED" && /position/.test(q.text)),
    ).toBe(true);
  });
});
