/**
 * Async database interface mirroring the Cloudflare D1 API shape, so repositories run unchanged on
 * better-sqlite3 (dev/tests) and D1 (Workers). Repositories must use only this interface with
 * parameterized SQL.
 */
export type SqlValue = string | number | null;

export interface RunResult {
  success: boolean;
  meta: { changes: number };
}

export interface BoundStatement {
  /** First row, or null when there is none. */
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<RunResult>;
}

export interface PreparedStatement {
  bind(...values: SqlValue[]): BoundStatement;
}

export interface Database {
  prepare(sql: string): PreparedStatement;
  /** Executes all statements atomically: either every statement applies or none does. */
  batch(statements: BoundStatement[]): Promise<RunResult[]>;
}
