// Local D1 for tests: Miniflare's real D1 (workerd + SQLite), in memory, no ports, no Cloudflare login.
// The generated migrations in apps/worker/migrations are applied exactly as `wrangler d1 migrations
// apply` would. Synthetic data only.
//
// Why Miniflare from a Node vitest run and not @cloudflare/vitest-pool-workers: the pool needs a
// vitest major that differs from the repo's vitest 2.x, and it runs the whole test file inside
// workerd, which cannot load better-sqlite3 for the SQLite side of the differential test. Miniflare
// exposes the same D1 binding to Node (`mf.getD1Database`), so both adapters run in one process.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, "..", "migrations");

/**
 * Split a migration file into single statements. D1's prepare() takes one statement, and trigger
 * bodies (`CREATE TRIGGER ... BEGIN ...; ...; END;`) contain semicolons, so a statement ends at a
 * line-ending `;` only when it is not inside a trigger body.
 */
export function splitSqlStatements(sql: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let inTrigger = false;
  for (const line of sql.split(/\r?\n/)) {
    const code = line.replace(/--.*$/, "").trim();
    if (code === "" && current.length === 0) continue;
    current.push(line);
    if (/^CREATE\s+TRIGGER\b/i.test(code)) inTrigger = true;
    const ends = inTrigger ? /^END\s*;$/i.test(code) : code.endsWith(";");
    if (ends) {
      out.push(current.join("\n"));
      current = [];
      inTrigger = false;
    }
  }
  if (current.join("").trim() !== "") out.push(current.join("\n"));
  return out.filter((s) => s.replace(/--.*$/gm, "").trim() !== "");
}

export async function applyMigrations(d1: D1Database): Promise<string[]> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const statements = splitSqlStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    await d1.batch(statements.map((s) => d1.prepare(s)));
  }
  return files;
}

export interface LocalD1 {
  d1: D1Database;
  dispose(): Promise<void>;
}

/** A fresh in-memory D1 with every migration applied. */
export async function createLocalD1(): Promise<LocalD1> {
  const mf = new Miniflare({
    workers: [
      {
        name: "d1-host",
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } }",
        compatibilityDate: "2025-09-01",
        d1Databases: { DB: "00000000-0000-4000-8000-000000000001" },
      },
    ],
    // No persist option: storage lives in memory and disappears on dispose.
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(d1);
  return { d1, dispose: () => mf.dispose() };
}
