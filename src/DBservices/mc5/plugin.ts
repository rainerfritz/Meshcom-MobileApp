// Driver on @capacitor-community/sqlite for the database meshcom_mc5 (unencrypted, next to meshcom and meshcom_secrets).
//
// How the plugin tracks connections (read in node_modules/@capacitor-community/sqlite, src/definitions.ts and the
// Java and Swift sides): the native side holds a dictionary of "RW_<name>"; every SQLiteConnection object holds its own
// JS dictionary. checkConnectionsConsistency() sends the JS keys: native entries the JS side does not know are
// removed, and when the JS side knows more than native holds, everything is closed and the JS dictionary is emptied.
// setEncryptionSecret (SecretStore.setup) closes all connections too. So:
// - this driver must use the SAME SQLiteConnection object as DatabaseService and SecretStore, or the main database
//   would drop this connection with its next consistency check (and ours would drop the main one);
// - it waits for the SecretStore setup before the first connection is made;
// - create, retrieve, open and close run under withConnLock (ConnLock.ts), statements do not;
// - the main database is closed at every disconnect, this one is not. But a consistency check can empty the JS
//   dictionary or the native side can lose the connection (web view reload): every call checks isConnection (JS only,
//   cheap), and a call that fails with a lost-connection error (ConnGone.ts: the wordings of Android, iOS and web)
//   opens the connection again and is tried once more (a transaction is run again from its start: it was rolled back).
// Statements go with transaction=false (the plugin must not start its own transaction inside ours). Only strings,
// numbers and null are parameters; a boolean or undefined that comes back is turned into 0/1 or null.
import { isConnGone } from "../ConnGone";
import type { Mc5Driver, Mc5Tx, SqlRow, SqlValue } from "./driver";

export const MC5_DB_NAME = "meshcom_mc5";

export interface PluginDb {
  isDBOpen(): Promise<{ result?: boolean }>;
  open(): Promise<void>;
  run(statement: string, values?: SqlValue[], transaction?: boolean): Promise<unknown>;
  query(statement: string, values?: SqlValue[]): Promise<{ values?: unknown[] }>;
  beginTransaction(): Promise<unknown>;
  commitTransaction(): Promise<unknown>;
  rollbackTransaction(): Promise<unknown>;
}

// the part of SQLiteConnection that is used: the real object fits
export interface PluginConn {
  isConnection(database: string, readonly: boolean): Promise<{ result?: boolean }>;
  retrieveConnection(database: string, readonly: boolean): Promise<PluginDb>;
  createConnection(database: string, encrypted: boolean, mode: string, version: number, readonly: boolean): Promise<PluginDb>;
  closeConnection(database: string, readonly: boolean): Promise<void>;
}

export interface PluginWiring {
  /** The one SQLiteConnection object of the app (the same as DatabaseService and SecretStore use). */
  getConnection: () => PluginConn;
  /** Resolves when the SecretStore setup is over (it closes all connections once). */
  ready: () => Promise<unknown>;
  /** withConnLock */
  lock: <T>(fn: () => Promise<T>) => Promise<T>;
  name?: string;
}


function cleanRow(raw: unknown): SqlRow {
  const out: SqlRow = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const [k, v] of Object.entries(raw)) {
    out[k] = typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) ? v : typeof v === "boolean" ? (v ? 1 : 0) : null;
  }
  return out;
}

async function rows(db: PluginDb, sql: string, params: SqlValue[]): Promise<SqlRow[]> {
  const res = await db.query(sql, params);
  return Array.isArray(res.values) ? res.values.map(cleanRow) : [];
}

const txOf = (db: PluginDb): Mc5Tx => ({
  run: async (sql, params = []) => {
    await db.run(sql, params, false);
  },
  query: (sql, params = []) => rows(db, sql, params),
});

export function createPluginDriver(w: PluginWiring): Mc5Driver {
  const name = w.name ?? MC5_DB_NAME;
  let db: PluginDb | null = null;

  const makeAndOpen = async (conn: PluginConn): Promise<PluginDb> => {
    let made: PluginDb;
    try {
      made = await conn.createConnection(name, false, "no-encryption", 1, false);
    } catch (e) {
      if (!String(e).includes("already exists")) throw e;
      // the native side still holds the connection of the last run of the web view
      await conn.closeConnection(name, false);
      made = await conn.createConnection(name, false, "no-encryption", 1, false);
    }
    if (!(await made.isDBOpen()).result) await made.open();
    return made;
  };

  const connect = async (force: boolean): Promise<PluginDb> => {
    const conn = w.getConnection();
    await w.ready();
    return w.lock(async () => {
      if (!force && (await conn.isConnection(name, false)).result) {
        try {
          const kept = await conn.retrieveConnection(name, false);
          if (!(await kept.isDBOpen()).result) await kept.open();
          return kept;
        } catch (e) {
          if (!isConnGone(e)) throw e;
        }
      }
      return makeAndOpen(conn);
    });
  };

  const handle = async (): Promise<PluginDb> => {
    if (db !== null && (await w.getConnection().isConnection(name, false)).result) return db;
    db = null;
    db = await connect(false);
    return db;
  };

  const reopen = async (): Promise<PluginDb> => {
    db = null;
    db = await connect(true);
    return db;
  };

  const withDb = async <T>(fn: (d: PluginDb) => Promise<T>): Promise<T> => {
    try {
      return await fn(await handle());
    } catch (e) {
      if (!isConnGone(e)) throw e;
      return fn(await reopen());
    }
  };

  const inTransaction = async <T>(d: PluginDb, fn: (tx: Mc5Tx) => Promise<T>): Promise<T> => {
    await d.beginTransaction();
    try {
      const out = await fn(txOf(d));
      await d.commitTransaction();
      return out;
    } catch (e) {
      try {
        await d.rollbackTransaction();
      } catch {
        // the connection is gone: nothing is left to roll back
      }
      throw e;
    }
  };

  return {
    run: async (sql, params = []) => {
      await withDb((d) => d.run(sql, params, false));
    },
    query: (sql, params = []) => withDb((d) => rows(d, sql, params)),
    transaction: async <T>(fn: (tx: Mc5Tx) => Promise<T>): Promise<T> => {
      try {
        return await inTransaction(await handle(), fn);
      } catch (e) {
        if (!isConnGone(e)) throw e;
        return inTransaction(await reopen(), fn);
      }
    },
  };
}
