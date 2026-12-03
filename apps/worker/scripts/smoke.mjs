// Smoke test against a running Worker: node scripts/smoke.mjs <baseUrl>
// Synthetic data only. Never prints tokens.
const base = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const origin = process.argv[3] ?? "https://ghostroute-kiro.vercel.app";
const u = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", origin, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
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

const h = await call("GET", "/api/health");
check("GET /api/health 200", h.res.status === 200, `status=${h.res.status}`);
check("CORS echoes allowed origin", h.res.headers.get("access-control-allow-origin") === origin);
check("CSP header present", Boolean(h.res.headers.get("content-security-policy")));

const bad = await call("GET", "/api/health", undefined, { origin: "https://evil.example" });
check("CORS rejects unknown origin", bad.res.headers.get("access-control-allow-origin") === null);

const c = await call("POST", "/api/compile", {
  text: "From the junction, turn left at the blue gate. Then walk past the kiosk with the red umbrella. Stop at the green door.",
});
check("POST /api/compile 200", c.res.status === 200, `status=${c.res.status} compiler=${c.json?.compiler ?? "n/a"}`);

const checkpoints = [
  { id: u(1), instruction: "Start at the blue gate", landmarkCues: [{ id: u(2), description: "Blue gate" }] },
  { id: u(3), instruction: "Turn left at the kiosk", landmarkCues: [{ id: u(4), description: "Kiosk" }], recoveryInstructions: "Ask at the shop" },
];
const created = await call("POST", "/api/routes", { name: "Smoke route", checkpoints });
check("POST /api/routes 201", created.res.status === 201, `status=${created.res.status}`);

if (created.res.status === 201) {
  const routeId = created.json.routeId;
  const recipient = new URL(created.json.shareUrl).searchParams.get("token");
  check("shareUrl uses web origin", created.json.shareUrl.startsWith(origin) || origin.startsWith("http://localhost"));
  const got = await call("GET", `/api/routes/${routeId}`, undefined, { authorization: `Bearer ${recipient}` });
  check("GET /api/routes/:id with recipient token 200", got.res.status === 200, `status=${got.res.status}`);
  const denied = await call("GET", `/api/routes/${routeId}`, undefined, { authorization: "Bearer " + "x".repeat(43) });
  check("GET /api/routes/:id with bad token 403", denied.res.status === 403, `status=${denied.res.status}`);
}

console.log(failed === 0 ? "SMOKE OK" : `SMOKE FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
