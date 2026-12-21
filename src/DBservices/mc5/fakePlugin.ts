// Test helper: a fake SQLiteConnection that models the dictionaries of @capacitor-community/sqlite and runs the
// statements on a real SQLite (one in-memory file per database name). Nothing in the app imports it.
// What it models, read from the plugin (CapacitorSQLite.java, CapacitorSQLite.swift, src/definitions.ts):
// - a JS dictionary (SQLiteConnection object) and a native dictionary; closeConnection goes to native first;
// - the wording of the errors of Android ("No available connection for database X", "database X not opened") and
//   iOS ("Connection to X not available", "Database X not opened or in read-only");
// - checkConnectionsConsistency: no JS keys: everything is closed; native holds entries the JS side does not know:
//   they are DROPPED WITHOUT CLOSING (Android about line 699, iOS about 651), so a transaction that was open on such a
//   connection keeps the file locked (the orphan); fewer native than JS entries: everything is closed.
import type { PluginConn, PluginDb } from "./plugin";
import type { SqlValue } from "./driver";
import { openTestDb } from "./sqliteTestDriver";

type File = ReturnType<typeof openTestDb>;
export type Wording = "android" | "ios";

const strip = (n: string): string => (n.endsWith(".db") ? n.slice(0, -3) : n);

export class FakePlugin implements PluginConn {
  files = new Map<string, File>(); // the databases on disk
  native = new Set<string>(); // native dictionary
  js = new Set<string>(); // JS dictionary of the SQLiteConnection object
  opened = new Set<string>();
  inTx = new Set<string>(); // databases with an open transaction
  orphans = new Set<string>(); // dropped by a consistency check while a transaction was open: the file stays locked
  log: string[] = [];
  creates = 0;
  /** isDBOpen of a lost connection: the plugin throws; false makes it answer false instead (open() then throws) */
  isDbOpenThrows = true;

  constructor(readonly wording: Wording = "android") {}

  private file(name: string): File {
    let f = this.files.get(name);
    if (!f) {
      f = openTestDb();
      this.files.set(name, f);
    }
    return f;
  }

  noConn(name: string): Error {
    return new Error(this.wording === "ios" ? `Connection to ${name} not available` : `No available connection for database ${name}`);
  }

  private notOpened(name: string): Error {
    return new Error(this.wording === "ios" ? `Database ${name} not opened or in read-only` : `database ${name} not opened`);
  }

  private live(name: string): File {
    if (!this.native.has(name)) throw this.noConn(name);
    if (!this.opened.has(name)) throw this.notOpened(name);
    if (this.orphans.has(name)) throw new Error("database is locked");
    return this.file(name);
  }

  private dbFor(name: string): PluginDb {
    return {
      isDBOpen: () => {
        if (!this.native.has(name) && this.isDbOpenThrows) return Promise.reject(this.noConn(name));
        return Promise.resolve({ result: this.opened.has(name) && this.native.has(name) });
      },
      open: () => {
        if (!this.native.has(name)) return Promise.reject(this.noConn(name));
        this.opened.add(name);
        return Promise.resolve();
      },
      run: (sql: string, values: SqlValue[] = [], transaction = true) => {
        try {
          if (transaction) throw new Error("the driver must pass transaction=false");
          this.live(name).prepare(sql).run(...values);
          return Promise.resolve({ changes: {} });
        } catch (e) {
          return Promise.reject(e);
        }
      },
      query: (sql: string, values: SqlValue[] = []) => {
        try {
          return Promise.resolve({ values: this.live(name).prepare(sql).all(...values) });
        } catch (e) {
          return Promise.reject(e);
        }
      },
      beginTransaction: () => this.exec(name, "BEGIN", true),
      commitTransaction: () => this.exec(name, "COMMIT", false),
      rollbackTransaction: () => this.exec(name, "ROLLBACK", false),
    };
  }

  private exec(name: string, sql: string, open: boolean): Promise<unknown> {
    try {
      this.live(name).exec(sql);
      if (open) this.inTx.add(name);
      else this.inTx.delete(name);
      return Promise.resolve({});
    } catch (e) {
      return Promise.reject(e);
    }
  }

  isConnection(database: string): Promise<{ result: boolean }> {
    return Promise.resolve({ result: this.js.has(strip(database)) });
  }

  retrieveConnection(database: string): Promise<PluginDb> {
    const name = strip(database);
    if (!this.js.has(name)) return Promise.reject(`Connection ${name} does not exist`);
    return Promise.resolve(this.dbFor(name));
  }

  createConnection(database: string): Promise<PluginDb> {
    const name = strip(database);
    this.log.push("create " + name);
    this.creates += 1;
    if (this.native.has(name) && !this.js.has(name)) return Promise.reject(new Error(`Connection ${name} already exists`));
    this.native.add(name);
    this.js.add(name);
    this.opened.delete(name);
    return Promise.resolve(this.dbFor(name));
  }

  closeConnection(database: string): Promise<void> {
    const name = strip(database);
    this.log.push("close " + name);
    if (!this.native.has(name)) return Promise.reject(this.noConn(name));
    this.release(name);
    this.native.delete(name);
    this.opened.delete(name);
    this.js.delete(name);
    return Promise.resolve();
  }

  // closing a database rolls back what is open and gives the lock back (an orphan is not in the native dictionary:
  // nothing can close it, its lock stays until the app is killed)
  private release(name: string): void {
    if (this.inTx.has(name)) {
      try {
        this.file(name).exec("ROLLBACK");
      } catch {
        // no transaction was open
      }
      this.inTx.delete(name);
    }
  }

  checkConnectionsConsistency(): Promise<{ result: boolean }> {
    this.log.push("check");
    const keys = [...this.js];
    const all = (): { result: boolean } => {
      for (const n of [...this.native]) this.release(n);
      this.native.clear();
      this.opened.clear();
      this.js.clear();
      return { result: false };
    };
    if (keys.length === 0) return Promise.resolve(all());
    if (this.native.size < keys.length) return Promise.resolve(all());
    for (const n of [...this.native]) {
      if (keys.includes(n)) continue;
      this.native.delete(n); // dropped, not closed
      this.opened.delete(n);
      if (this.inTx.has(n)) this.orphans.add(n);
    }
    return Promise.resolve({ result: this.native.size === keys.length });
  }

  /** what a consistency check does when the JS side knows less: everything closed, the JS list empty */
  dropAll(): void {
    for (const n of [...this.native]) this.release(n);
    this.native.clear();
    this.opened.clear();
    this.js.clear();
  }

  /** the native side lost the connection, the JS dictionary still lists it */
  loseNative(): void {
    for (const n of [...this.native]) this.release(n);
    this.native.clear();
    this.opened.clear();
  }

  /** the web view died in the middle of a transaction: the JS list is empty, native still holds the open connection */
  diedInTransaction(): void {
    this.js.clear();
  }

  /** the web view was reloaded: a new SQLiteConnection object, the native side still holds the old connection */
  reloadWebView(): void {
    this.js.clear();
    this.opened.clear();
  }

  /** another database that lives in this plugin (the secrets or the main one), known to both sides */
  addOther(name: string): void {
    this.native.add(name);
    this.js.add(name);
    this.opened.add(name);
  }
}
