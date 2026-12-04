/**
 * Playwright mocks for the Geo_Proxy (/api/geo/*). Level (a): page.route on the browser's calls, so
 * the real API never calls Geoapify. Fixtures are synthetic (tests/e2e/fixtures/geo/*.json).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

// Playwright loads specs as CommonJS, where import.meta is a syntax error. Tests run from the repo root.
const dir = resolve(process.cwd(), "tests/e2e/fixtures/geo") + "/";

export type GeoFixtureName =
  | "autocomplete-0"
  | "autocomplete-1"
  | "autocomplete-3"
  | "reverse-1"
  | "quota-exhausted"
  | "rate-limited"
  | "no-key"
  | "status-ok"
  | "status-no-key"
  | "status-quota"
  | "route-ok"
  | "route-null"
  | "route-failure";

export function loadGeoFixture(name: GeoFixtureName): unknown {
  return JSON.parse(readFileSync(`${dir}${name}.json`, "utf8"));
}

type Endpoint = "status" | "autocomplete" | "reverse" | "route";
export interface GeoMockSpec {
  fixture: GeoFixtureName;
  /** HTTP status. Default 200. */
  status?: number;
}
export type GeoMockConfig = Partial<Record<Endpoint, GeoMockSpec>>;

const STATUS_FOR: Partial<Record<GeoFixtureName, number>> = {
  "quota-exhausted": 429,
  "rate-limited": 429,
  "route-failure": 500,
};

/** Presets. Each maps all four endpoints. */
export const geoPresets = {
  /** One autocomplete result, a reverse hit and a route with steps. */
  ok: { status: { fixture: "status-ok" }, autocomplete: { fixture: "autocomplete-1" }, reverse: { fixture: "reverse-1" }, route: { fixture: "route-ok" } },
  several: { status: { fixture: "status-ok" }, autocomplete: { fixture: "autocomplete-3" }, reverse: { fixture: "reverse-1" }, route: { fixture: "route-ok" } },
  unmapped: { status: { fixture: "status-ok" }, autocomplete: { fixture: "autocomplete-0" }, reverse: { fixture: "reverse-1" }, route: { fixture: "route-null" } },
  quota: { status: { fixture: "status-quota" }, autocomplete: { fixture: "quota-exhausted" }, reverse: { fixture: "quota-exhausted" }, route: { fixture: "quota-exhausted" } },
  rateLimited: { status: { fixture: "status-ok" }, autocomplete: { fixture: "rate-limited" }, reverse: { fixture: "rate-limited" }, route: { fixture: "rate-limited" } },
  noKey: { status: { fixture: "status-no-key" }, autocomplete: { fixture: "no-key" }, reverse: { fixture: "no-key" }, route: { fixture: "no-key" } },
  routeFailure: { status: { fixture: "status-ok" }, autocomplete: { fixture: "autocomplete-1" }, reverse: { fixture: "reverse-1" }, route: { fixture: "route-failure" } },
} satisfies Record<string, GeoMockConfig>;

export interface GeoMockHandle {
  /** Request bodies/URLs seen per endpoint, for assertions (e.g. no traveler coordinates). */
  calls: Record<Endpoint, { method: string; url: string; body: string | null }[]>;
  /** Swap one endpoint's response mid-test. */
  set(endpoint: Endpoint, spec: GeoMockSpec): void;
}

/**
 * Mock `/api/geo/*` on a page or context. Unmocked endpoints get 404 so a missing mock is loud.
 * Also fulfils map tile hosts with an empty 204 so no real tile request leaves the test.
 */
export async function mockGeo(target: Page | BrowserContext, config: GeoMockConfig = geoPresets.ok): Promise<GeoMockHandle> {
  const current: GeoMockConfig = { ...config };
  const calls: GeoMockHandle["calls"] = { status: [], autocomplete: [], reverse: [], route: [] };

  await target.route(/\/api\/geo\/(status|autocomplete|reverse|route)(\?.*)?$/, async (route) => {
    const req = route.request();
    const endpoint = new URL(req.url()).pathname.split("/").pop() as Endpoint;
    calls[endpoint].push({ method: req.method(), url: req.url(), body: req.postData() });
    const spec = current[endpoint];
    if (!spec) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found." } }) });
      return;
    }
    await route.fulfill({
      status: spec.status ?? STATUS_FOR[spec.fixture] ?? 200,
      contentType: "application/json",
      body: JSON.stringify(loadGeoFixture(spec.fixture)),
    });
  });

  await target.route(/^https:\/\/([a-z0-9-]+\.)?(tile\.openstreetmap\.org|basemaps\.cartocdn\.com|tiles\.openfreemap\.org|maps\.geoapify\.com)\//, (route) =>
    route.fulfill({ status: 204, body: "" }),
  );

  return { calls, set: (endpoint, spec) => void (current[endpoint] = spec) };
}
