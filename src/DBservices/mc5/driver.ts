// The thin driver every part of the MeshCom 5 database runs through. The plugin driver (plugin.ts) talks to
// @capacitor-community/sqlite; the tests use a real SQLite behind the same interface (sqliteTestDriver.ts).
// Values are always parameters, never part of the SQL text. Only these types go in and out: null, number, string.
// Binary data is stored as base64 TEXT (b64.ts), because the plugin treats Uint8Array differently on web, iOS and Android.

export type SqlValue = string | number | null;
export type SqlRow = Record<string, SqlValue>;

export interface Mc5Tx {
  run(sql: string, params?: SqlValue[]): Promise<void>;
  query(sql: string, params?: SqlValue[]): Promise<SqlRow[]>;
}

export interface Mc5Driver extends Mc5Tx {
  /** All statements of fn or none: a throw rolls back. Calls of the same driver must not overlap (Mc5Core serialises them). */
  transaction<T>(fn: (tx: Mc5Tx) => Promise<T>): Promise<T>;
}

export const DAY_MS = 86_400_000;

/** A value read from a row as a finite integer, or null. */
export function intOf(v: SqlValue | undefined): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) ? v : null;
}

export function strOf(v: SqlValue | undefined): string | null {
  return typeof v === "string" ? v : null;
}
