// A real SQLite behind the Mc5Driver interface for the tests: node:sqlite of the local Node (no package added).
// Test code only; nothing in the app imports it. `fail` lets a test break a statement to see what a transaction leaves.
import { createRequire } from "node:module";
import type { DatabaseSync as Db } from "node:sqlite";
import type { Mc5Driver, Mc5Tx, SqlRow, SqlValue } from "./driver";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

export interface TestDriver extends Mc5Driver {
  raw: Db;
  /** called with every statement; throwing makes it fail like a broken connection */
  fail: ((sql: string) => void) | null;
  statements: string[];
}

export function openTestDb(path = ":memory:"): Db {
  return new DatabaseSync(path);
}

export function sqliteTestDriver(db: Db = openTestDb()): TestDriver {
  let inTx = false;
  const d: TestDriver = {
    raw: db,
    fail: null,
    statements: [],
    run(sql: string, params: SqlValue[] = []): Promise<void> {
      try {
        d.statements.push(sql);
        d.fail?.(sql);
        db.prepare(sql).run(...params);
        return Promise.resolve();
      } catch (e) {
        return Promise.reject(e);
      }
    },
    query(sql: string, params: SqlValue[] = []): Promise<SqlRow[]> {
      try {
        d.statements.push(sql);
        d.fail?.(sql);
        return Promise.resolve(db.prepare(sql).all(...params) as SqlRow[]);
      } catch (e) {
        return Promise.reject(e);
      }
    },
    async transaction<T>(fn: (tx: Mc5Tx) => Promise<T>): Promise<T> {
      if (inTx) throw new Error("nested transaction: the core must serialise calls");
      inTx = true;
      db.exec("BEGIN");
      try {
        const out = await fn(d);
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      } finally {
        inTx = false;
      }
    },
  };
  return d;
}
