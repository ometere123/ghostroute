import Database from "better-sqlite3";
import type { Database as Db } from "better-sqlite3";
import { migrations, type Migration } from "./migrations";

export type { Db };

/** Resolve the database path: explicit argument, then DATABASE_PATH, then in-memory. */
export function resolveDatabasePath(explicit?: string): string {
  return explicit ?? process.env["DATABASE_PATH"] ?? ":memory:";
}

/** Open a SQLite connection with foreign keys on. Does not run migrations. */
export function openDatabase(path?: string): Db {
  const resolved = resolveDatabasePath(path);
  const db = new Database(resolved);
  db.pragma("foreign_keys = ON");
  if (resolved !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  return db;
}

/** Apply pending migrations in order, each in its own transaction. Returns applied ids. */
export function runMigrations(db: Db, list: readonly Migration[] = migrations): number[] {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id INTEGER PRIMARY KEY,
       name TEXT NOT NULL,
       applied_at TEXT NOT NULL
     )`,
  );
  const done = new Set(
    db
      .prepare("SELECT id FROM schema_migrations")
      .all()
      .map((r) => (r as { id: number }).id),
  );
  const insert = db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)");
  const applied: number[] = [];
  for (const m of [...list].sort((a, b) => a.id - b.id)) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      insert.run(m.id, m.name, new Date().toISOString());
    })();
    applied.push(m.id);
  }
  return applied;
}

/** Open a database and bring it to the latest schema. */
export function createDatabase(path?: string): Db {
  const db = openDatabase(path);
  runMigrations(db);
  return db;
}
