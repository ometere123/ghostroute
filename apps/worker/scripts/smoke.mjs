// Smoke test against a running Worker.
//   node scripts/smoke.mjs <baseUrl> [webOrigin] [--live]
// --live also runs the AI compile check (2 OpenAI-backed calls at most: 1 miss, 1 cache hit).
// Synthetic data only. Never prints tokens. Revokes every route it creates.
const args = process.argv.slice(2);
const live = args.includes("--live");
const pos = args.filter((a) => !a.startsWith("--"));
const base = (pos[0] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const origin = pos[1] ?? "https://ghostroute-kiro.vercel.app";
const u = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TIMEOUT_MS = 30_000;

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", origin, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { res, json };
}

let failed = 0;
const check = (label, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`);
  if (!ok) failed++;
};
const bearer = (t) => ({ authorization: `Bearer ${t}` });
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- Health and CORS -------------------------------------------------------
const h = await call("GET", "/api/health");
check("GET /api/health 200 + db ok", h.res.status === 200 && h.json?.db === "ok", `status=${h.res.status} db=${h.json?.db}`);
check("CORS echoes allowed origin", h.res.headers.get("access-control-allow-origin") === origin);
check("CSP header present", Boolean(h.res.headers.get("content-security-policy")));
const bad = await call("GET", "/api/health", undefined, { origin: "https://evil.example" });
check("CORS refuses unknown origin", bad.res.headers.get("access-control-allow-origin") === null);

// --- Deterministic compile -------------------------------------------------
const c = await call("POST", "/api/compile", {
  text: "From the junction, turn left at the blue gate. Then walk past the kiosk with the red umbrella. Stop at the green door.",
  preferLocal: true,
});
check(
  "POST /api/compile preferLocal -> rules",
  c.res.status === 200 && c.json?.compiler === "rules" && c.json?.fallbackReason === "USER_PREFERS_LOCAL",
  `status=${c.res.status} compiler=${c.json?.compiler} reason=${c.json?.fallbackReason}`,
);

// --- Route lifecycle ---------------------------------------------------------
const anchor = { lat: 6.5244, lng: 3.3792, accuracyM: 12.5, capturedAt: "2026-01-01T10:00:00.000Z", source: "manual" };
const checkpoints = [
  { id: u(1), instruction: "Start at the blue gate", landmarkCues: [{ id: u(2), description: "Blue gate" }], anchor },
  { id: u(3), instruction: "Turn left at the kiosk", landmarkCues: [{ id: u(4), description: "Kiosk" }], recoveryInstructions: "Ask at the shop" },
];
const created = await call("POST", "/api/routes", { name: "Smoke route (synthetic)", checkpoints });
check("POST /api/routes 201", created.res.status === 201, `status=${created.res.status}`);

if (created.res.status === 201) {
  const routeId = created.json.routeId;
  const author = created.json.token;
  const recipient = new URL(created.json.shareUrl).searchParams.get("token");
  try {
    check("shareUrl uses web origin", created.json.shareUrl.startsWith(origin + "/"));

    const got = await call("GET", `/api/routes/${routeId}`, undefined, bearer(recipient));
    check("GET route with recipient token 200", got.res.status === 200, `status=${got.res.status}`);
    check("GPS anchor round-trips identically", sameJson(got.json?.route?.checkpoints?.[0]?.anchor, anchor));
    check("checkpoint without anchor stays without", got.json?.route?.checkpoints?.[1]?.anchor === undefined);

    const denied = await call("GET", `/api/routes/${routeId}`, undefined, bearer("x".repeat(43)));
    check("GET route with bad token 403", denied.res.status === 403, `status=${denied.res.status}`);

    const rList = await call("GET", `/api/routes/${routeId}/reports`, undefined, bearer(recipient));
    check("recipient token 403 on GET reports", rList.res.status === 403, `status=${rList.res.status}`);
    const rPub = await call("POST", `/api/routes/${routeId}/versions`, { checkpoints }, bearer(recipient));
    check("recipient token 403 on publish", rPub.res.status === 403, `status=${rPub.res.status}`);
    const rDel = await call("DELETE", `/api/routes/${routeId}`, undefined, bearer(recipient));
    check("recipient token 403 on revoke", rDel.res.status === 403, `status=${rDel.res.status}`);

    // Reports: two travelers (distinct idempotency keys) report the same thing -> one report, count 2.
    const report = { checkpointIndex: 1, type: "MISSING_LANDMARK", note: "Kiosk not found (smoke test)" };
    const r1 = await call("POST", `/api/routes/${routeId}/reports`, report, { ...bearer(recipient), "idempotency-key": crypto.randomUUID() });
    const r2 = await call("POST", `/api/routes/${routeId}/reports`, report, { ...bearer(recipient), "idempotency-key": crypto.randomUUID() });
    check("POST report 201/200", [200, 201].includes(r1.res.status) && [200, 201].includes(r2.res.status), `status=${r1.res.status},${r2.res.status}`);
    check("duplicate report reuses reportId", r1.json?.reportId !== undefined && r1.json?.reportId === r2.json?.reportId);
    const list = await call("GET", `/api/routes/${routeId}/reports`, undefined, bearer(author));
    const rep = list.json?.reports?.find((r) => r.id === r1.json?.reportId);
    check("author lists reports, occurrenceCount 2", list.res.status === 200 && rep?.occurrenceCount === 2, `status=${list.res.status} count=${rep?.occurrenceCount}`);

    // Publish v2 with If-Match, then a stale If-Match.
    const before = await call("GET", `/api/routes/${routeId}`, undefined, bearer(author));
    const rev = before.json?.revision;
    const v2cps = checkpoints.map((cp, i) => (i === 1 ? { ...cp, instruction: "Turn left at the new kiosk" } : cp));
    const pub = await call("POST", `/api/routes/${routeId}/versions`, { checkpoints: v2cps }, { ...bearer(author), "if-match": `"${rev}"` });
    check("publish v2 with If-Match -> version 2", pub.res.status === 200 && pub.json?.version === 2, `status=${pub.res.status} version=${pub.json?.version}`);
    const stale = await call("POST", `/api/routes/${routeId}/versions`, { checkpoints: v2cps }, { ...bearer(author), "if-match": `"${rev}"` });
    check("stale If-Match -> 409", stale.res.status === 409, `status=${stale.res.status}`);
    const after = await call("GET", `/api/routes/${routeId}`, undefined, bearer(recipient));
    check("recipient sees v2 with anchor kept", after.json?.route?.version === 2 && sameJson(after.json?.route?.checkpoints?.[0]?.anchor, anchor));
  } finally {
    const rev = await call("DELETE", `/api/routes/${routeId}`, undefined, bearer(author));
    check("author revoke 200", rev.res.status === 200 && rev.json?.status === "REVOKED", `status=${rev.res.status}`);
    const gone = await call("GET", `/api/routes/${routeId}`, undefined, bearer(recipient));
    check("recipient GET after revoke 403", gone.res.status === 403, `status=${gone.res.status}`);
  }
}

// --- Live AI compile (opt-in) ---------------------------------------------
if (live) {
  const text =
    "From the junction by the Total filling station, go straight reach the yellow church, then branch left before the big mango tree; the house na the one with blue gate";
  const status = await call("GET", "/api/ai/status");
  console.log(`INFO /api/ai/status available=${status.json?.available} reason=${status.json?.reason ?? "-"} model=${status.json?.model}`);
  const a1 = await call("POST", "/api/compile", { text });
  check("LIVE compile -> compiler ai", a1.res.status === 200 && a1.json?.compiler === "ai", `status=${a1.res.status} compiler=${a1.json?.compiler} reason=${a1.json?.fallbackReason ?? "-"}`);
  const descs = [
    ...(a1.json?.draft?.landmarks ?? []).map((l) => l.description),
    ...(a1.json?.draft?.checkpoints ?? []).flatMap((cp) => cp.landmarkCues.map((l) => l.description)),
  ];
  const notVerbatim = descs.filter((d) => !text.includes(d));
  check("LIVE every landmark is verbatim in input", descs.length > 0 && notVerbatim.length === 0, `landmarks=${JSON.stringify([...new Set(descs)])} notVerbatim=${JSON.stringify(notVerbatim)}`);
  const a2 = await call("POST", "/api/compile", { text });
  check("LIVE repeat compile -> ai, same draft (cache)", a2.json?.compiler === "ai" && sameJson(a2.json?.draft?.landmarks?.map((l) => l.description), a1.json?.draft?.landmarks?.map((l) => l.description)), `compiler=${a2.json?.compiler} reason=${a2.json?.fallbackReason ?? "-"}`);
}

console.log(failed === 0 ? "SMOKE OK" : `SMOKE FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
