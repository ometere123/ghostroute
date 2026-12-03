import type { Database as SqliteDb } from "better-sqlite3";
import type { BoundStatement, Database, PreparedStatement, RunResult, SqlValue } from "./database";

/** Bound statement that can also run synchronously, which `batch` needs inside a transaction. */
class SqliteBoundStatement implements BoundStatement {
  constructor(
    private readonly db: SqliteDb,
    readonly sql: string,
    private readonly values: SqlValue[],
  ) {}

  runSync(): RunResult {
    const info = this.db.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: info.changes } };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.values) as T | undefined;
    return row ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.values) as T[] };
  }

  async run(): Promise<RunResult> {
    return this.runSync();
  }
}

/** Wrap a better-sqlite3 connection in the D1-shaped `Database` interface. */
export function createSqliteDatabase(raw: SqliteDb): Database {
  return {
    prepare(sql: string): PreparedStatement {
      return { bind: (...values: SqlValue[]) => new SqliteBoundStatement(raw, sql, values) };
    },
    async batch(statements: BoundStatement[]): Promise<RunResult[]> {
      const run = raw.transaction((list: SqliteBoundStatement[]) => list.map((s) => s.runSync()));
      return run(
        statements.map((s) => {
          if (!(s instanceof SqliteBoundStatement)) throw new Error("batch: statement from a different database");
          return s;
        }),
      );
    },
  };
}
