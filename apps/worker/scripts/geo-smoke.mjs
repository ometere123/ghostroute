// Live geo smoke against a deployed Worker (not run in CI). Uses about 6 provider credits.
//   node apps/worker/scripts/geo-smoke.mjs <workerUrl>
// Prints only statuses, counts and PASS/FAIL. Never prints the key, provider URLs or coordinates.
// Exits non-zero on any failure.
const base = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!/^https?:\/\//.test(base)) {
  console.error("Usage: node apps/worker/scripts/geo-smoke.mjs <workerUrl>");
  process.exit(2);
}
const TIMEOUT_MS = 30_000;
const QUERY = "Ikeja City Mall, Lagos";
const ROUTE_QUERY = "Allen Avenue roundabout, Lagos";

async function call(method, path, body, headers = {}) {
  try {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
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
    return { status: res.status, json };
  } catch (e) {
    return { status: 0, json: undefined, error: e?.name ?? "error" };
  }
}

let failed = 0;
const check = (label, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`);
  if (!ok) failed++;
};

const inNigeria = (c) =>
  c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && c.lat >= 4 && c.lat <= 14 && c.lng >= 2.6 && c.lng <= 14.7;
const auto = (text, headers) =>
  call("GET", `/api/geo/autocomplete?text=${encodeURIComponent(text)}&countrycode=ng`, undefined, headers);

// 1. Status
const st = await call("GET", "/api/geo/status");
check("GET /api/geo/status reports available", st.status === 200 && st.json?.available === true, `status=${st.status} available=${st.json?.available}`);

// 2. Autocomplete (origin)
const a1 = await auto(QUERY);
const cands = Array.isArray(a1.json?.candidates) ? a1.json.candidates : [];
check("autocomplete returns >=1 candidate", a1.status === 200 && cands.length >= 1, `status=${a1.status} count=${cands.length}`);
check("every candidate inside Nigeria bbox", cands.length > 0 && cands.every(inNigeria), `checked=${cands.length}`);
check("attribution present", typeof a1.json?.attribution === "string" && a1.json.attribution.length > 0);

// Destination from a second autocomplete (1 credit)
const a2 = await auto(ROUTE_QUERY);
const dests = Array.isArray(a2.json?.candidates) ? a2.json.candidates : [];
check("destination autocomplete returns >=1 candidate", a2.status === 200 && dests.length >= 1, `status=${a2.status} count=${dests.length}`);

// 3 + 4. Routes
const from = cands[0];
const to = dests[0];
async function routeCheck(mode) {
  if (!from || !to) return check(`${mode} route`, false, "no waypoints");
  const r = await call("POST", "/api/geo/route", {
    mode,
    waypoints: [
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
    ],
  });
  const route = r.json?.route;
  check(`${mode} route returns 200 with a route`, r.status === 200 && !!route, `status=${r.status}`);
  if (!route) return;
  const geom = Array.isArray(route.geometry) ? route.geometry : [];
  check(`${mode} geometry has >=2 points`, geom.length >= 2, `points=${geom.length}`);
  check(`${mode} distanceM > 0 and durationS > 0`, route.distanceM > 0 && route.durationS > 0);
  const steps = (route.legs ?? []).flatMap((l) => l.steps ?? []);
  check(
    `${mode} steps have instruction text`,
    steps.length > 0 && steps.every((s) => typeof s.instruction === "string" && s.instruction.trim().length > 0),
    `steps=${steps.length}`,
  );
  const withCoord = steps.filter((s) => s.coordinate);
  const eps = 1e-5;
  const onGeom = withCoord.filter((s) =>
    geom.some((g) => Math.abs(g.lat - s.coordinate.lat) <= eps && Math.abs(g.lng - s.coordinate.lng) <= eps),
  );
  check(`${mode} step coordinates lie on geometry`, withCoord.length > 0 && onGeom.length === withCoord.length, `onGeometry=${onGeom.length}/${withCoord.length}`);
}
await routeCheck("walk");
await routeCheck("drive");

// 5. Repeat autocomplete (cache). Same text, so it must not spend credits again.
const a3 = await auto(QUERY);
const same = JSON.stringify(a3.json?.candidates) === JSON.stringify(a1.json?.candidates);
check("repeat autocomplete 200 with identical candidates", a3.status === 200 && same, `status=${a3.status}`);
console.log(`INFO cache header/field exposed: ${a3.json && "cache" in a3.json ? "yes" : "no"}; reporting status only`);

// 6. Over-long query -> 422
const long = await auto("x".repeat(201));
check("over-long query returns 422", long.status === 422, `status=${long.status}`);

// 7. Device header
const dev = await auto(QUERY, { "X-GhostRoute-Device": "smoke-device-0001" });
check("request with X-GhostRoute-Device returns 200", dev.status === 200, `status=${dev.status}`);

console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
