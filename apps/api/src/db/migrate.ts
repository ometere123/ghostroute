import { openDatabase, runMigrations, resolveDatabasePath } from "./client";

const path = resolveDatabasePath();
if (path === ":memory:") {
  console.warn("DATABASE_PATH is not set; migrating a throwaway in-memory database.");
}
const db = openDatabase(path);
const applied = runMigrations(db);
db.close();
console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database is up to date.");
