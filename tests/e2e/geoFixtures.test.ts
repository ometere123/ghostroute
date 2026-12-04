import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { GeoAutocompleteResponseSchema, GeoReverseResponseSchema, GeoRouteResponseSchema, GeoStatusResponseSchema } from "@ghostroute/core";

const f = (n: string) => JSON.parse(readFileSync(`tests/e2e/fixtures/geo/${n}.json`, "utf8"));
it("fixtures match core schemas", () => {
  for (const n of ["autocomplete-0", "autocomplete-1", "autocomplete-3", "no-key"]) expect(GeoAutocompleteResponseSchema.safeParse(f(n)).success, n).toBe(true);
  for (const n of ["reverse-1", "no-key"]) expect(GeoReverseResponseSchema.safeParse(f(n)).success, n).toBe(true);
  for (const n of ["route-ok", "route-null", "no-key"]) expect(GeoRouteResponseSchema.safeParse(f(n)).success, n).toBe(true);
  for (const n of ["status-ok", "status-no-key", "status-quota"]) expect(GeoStatusResponseSchema.safeParse(f(n)).success, n).toBe(true);
});
