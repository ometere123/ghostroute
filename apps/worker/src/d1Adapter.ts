import type {
  BoundStatement,
  Database,
  PreparedStatement,
  RunResult,
  SqlValue,
} from "../../api/src/db/database";

/**
 * Bound statement backed by a D1 prepared statement. Keeps the native statement so `batch` can hand
 * it to `D1Database.batch`, which runs all statements in one implicit transaction.
 */
class D1BoundStatement implements BoundStatement {
  constructor(readonly native: D1PreparedStatement) {}

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    // D1 returns null when there is no row.
    return (await this.native.first<T>()) ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    const res = await this.native.all<T>();
    return { results: res.results ?? [] };
  }

  async run(): Promise<RunResult> {
    return toRunResult(await this.native.run());
  }
}

/** Map D1's result to the shape repositories read: `success` and `meta.changes`. */
function toRunResult(res: { success: boolean; meta?: { changes?: number } }): RunResult {
  return { success: res.success, meta: { changes: res.meta?.changes ?? 0 } };
}

/**
 * Wrap a D1 binding in the D1-shaped `Database` interface used by the repositories.
 * `batch` is atomic: D1 rolls back every statement if one fails (for example a trigger abort or a
 * unique violation), the same guarantee as the better-sqlite3 adapter's transaction.
 */
export function createD1Database(d1: D1Database): Database {
  return {
    prepare(sql: string): PreparedStatement {
      return {
        bind: (...values: SqlValue[]) => new D1BoundStatement(d1.prepare(sql).bind(...values)),
      };
    },
    async batch(statements: BoundStatement[]): Promise<RunResult[]> {
      if (statements.length === 0) return [];
      const natives = statements.map((s) => {
        if (!(s instanceof D1BoundStatement)) throw new Error("batch: statement from a different database");
        return s.native;
      });
      const results = await d1.batch(natives);
      return results.map(toRunResult);
    },
  };
}
