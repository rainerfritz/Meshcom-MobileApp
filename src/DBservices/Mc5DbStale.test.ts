// The orphan of meshcom_mc5 (item: the web view dies inside a transaction, the main database's consistency check runs
// first after the reload). The wiring is the real one: DatabaseService.checkDbConn and appDriver() (mc5/default.ts)
// on a fake SQLiteConnection (mc5/fakePlugin.ts) that drops native entries the JS side does not know WITHOUT closing
// them, as CapacitorSQLite.java (about 699) and CapacitorSQLite.swift (about 651) do. Such an orphan keeps the file
// locked until the app is killed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQLiteConnection } from "@capacitor-community/sqlite";
import { createPluginDriver, MC5_DB_NAME } from "./mc5/plugin";
import { FakePlugin } from "./mc5/fakePlugin";
import type { Wording } from "./mc5/fakePlugin";
import { clock, T0 } from "./mc5/testKit";
import { Mc5Db } from "./Mc5Db";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("../utils/LogService", () => ({ default: { log: vi.fn() } }));

const load = async (p: FakePlugin) => {
  vi.resetModules();
  const { default: DatabaseService } = await import("./DataBaseService");
  const { appDriver } = await import("./mc5/default");
  const { withConnLock } = await import("./ConnLock"); // the instance the modules above use
  DatabaseService.connection = p as unknown as SQLiteConnection;
  return { DatabaseService, appDriver, withConnLock };
};

// the last run of the app died inside a transaction of meshcom_mc5; the secrets database is known to both sides
async function dieInTransaction(p: FakePlugin): Promise<void> {
  const old = new Mc5Db(createPluginDriver({ getConnection: () => p, ready: () => Promise.resolve(), lock: (fn) => fn() }), clock().now);
  await old.xids.add(1, T0);
  p.files.get(MC5_DB_NAME)!.exec("BEGIN");
  p.inTx.add(MC5_DB_NAME);
  p.diedInTransaction();
  p.addOther("meshcom_secrets");
  p.log.length = 0;
}

const closes = (p: FakePlugin): number => p.log.filter((l) => l === "close " + MC5_DB_NAME).length;

describe.each<Wording>(["android", "ios"])("meshcom_mc5 after a web view that died in a transaction, %s", (w) => {
  let p: FakePlugin;
  beforeEach(() => {
    p = new FakePlugin(w);
  });

  it("main database first: the leftover connection is closed before the consistency check, nothing stays locked", async () => {
    await dieInTransaction(p);
    const { DatabaseService, appDriver } = await load(p);
    await DatabaseService.checkDbConn();
    expect(p.orphans.size).toBe(0);
    expect(p.log.indexOf("close " + MC5_DB_NAME)).toBeGreaterThanOrEqual(0);
    expect(p.log.indexOf("close " + MC5_DB_NAME)).toBeLessThan(p.log.indexOf("check"));
    const db = new Mc5Db(appDriver(), clock().now);
    await db.xids.add(2, T0 + 1);
    expect(await db.xids.recent(0)).toEqual([1, 2]);
  });

  it("both start at the same moment (app start): the new database is usable and was closed natively once", async () => {
    await dieInTransaction(p);
    const { DatabaseService, appDriver } = await load(p);
    const db = new Mc5Db(appDriver(), clock().now);
    const [, , rows] = await Promise.all([DatabaseService.checkDbConn(), db.xids.add(2, T0 + 1), db.xids.recent(0)]);
    expect(rows).toBeDefined();
    expect(p.orphans.size).toBe(0);
    expect(await db.xids.recent(0)).toEqual([1, 2]);
    expect(closes(p)).toBe(1);
  });

  it("the new database first: the leftover is closed before its connection is made (no failed create)", async () => {
    await dieInTransaction(p);
    const { appDriver } = await load(p);
    const db = new Mc5Db(appDriver(), clock().now);
    expect(await db.xids.recent(0)).toEqual([1]);
    expect(p.log.filter((l) => l === "create " + MC5_DB_NAME)).toHaveLength(1);
    expect(closes(p)).toBe(1);
  });

  it("never closes a connection that this run of the app has already opened", async () => {
    const { DatabaseService, appDriver, withConnLock } = await load(p);
    p.addOther("meshcom_secrets");
    // a driver that does not wait for the shared step: it gets its connection before the main database starts
    const early = new Mc5Db(createPluginDriver({ getConnection: () => p, ready: () => Promise.resolve(), lock: withConnLock }), clock().now);
    await early.xids.add(1, T0);
    expect(p.js.has(MC5_DB_NAME)).toBe(true);
    await DatabaseService.checkDbConn();
    expect(closes(p)).toBe(0);
    expect(p.log.filter((l) => l === "create " + MC5_DB_NAME)).toHaveLength(1);
    const db = new Mc5Db(appDriver(), clock().now);
    expect(await db.xids.recent(0)).toEqual([1]);
    expect(closes(p)).toBe(0);
  });

  it("only once per run: a later checkDbConn (reconnect) does not close it again", async () => {
    const { DatabaseService, appDriver } = await load(p);
    const db = new Mc5Db(appDriver(), clock().now);
    await DatabaseService.checkDbConn(); // nothing to close: the error is ignored
    await db.xids.add(1, T0);
    expect(closes(p)).toBe(1);
    p.js.delete(MC5_DB_NAME); // the JS side lost it, native still holds it
    await DatabaseService.checkDbConn();
    expect(closes(p)).toBe(1);
  });

  it("the driver of the app (default.ts) makes its connection under withConnLock", async () => {
    const { DatabaseService, appDriver, withConnLock } = await load(p);
    await DatabaseService.checkDbConn(); // the one-time step is over: only the lock of the driver itself is left
    let free: () => void = () => undefined;
    const held = withConnLock(() => new Promise<void>((r) => {
      free = r;
    }));
    const first = new Mc5Db(appDriver(), clock().now).xids.add(1, T0);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.log.filter((l) => l === "create " + MC5_DB_NAME)).toHaveLength(0); // a consistency check could be running
    free();
    await held;
    await first;
    expect(p.log.filter((l) => l === "create " + MC5_DB_NAME)).toHaveLength(1);
  });
});
