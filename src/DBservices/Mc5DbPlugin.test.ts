// The plugin driver (mc5/plugin.ts) against a fake SQLiteConnection (mc5/fakePlugin.ts) that models the plugin's
// dictionaries and runs the statements on a real SQLite. Rules read from the plugin: JS and native lists, consistency
// check, closed connections (Android and iOS wording), a native connection left over from a reloaded web view.
import { describe, expect, it } from "vitest";
import { withConnLock } from "./ConnLock";
import { isConnGone as isGone } from "./ConnGone";
import { createPluginDriver, MC5_DB_NAME } from "./mc5/plugin";
import { FakePlugin } from "./mc5/fakePlugin";
import type { Wording } from "./mc5/fakePlugin";
import { bit, blocksOf, feed, obj, clock, T0 } from "./mc5/testKit";
import { Mc5Db } from "./Mc5Db";

function setup(p: FakePlugin, extra: { ready?: () => Promise<unknown> } = {}) {
  const clk = clock();
  const order: string[] = [];
  const driver = createPluginDriver({
    getConnection: () => p,
    ready: extra.ready ?? (() => Promise.resolve()),
    lock: <T>(fn: () => Promise<T>) => {
      order.push("lock");
      return withConnLock(fn);
    },
  });
  return { db: new Mc5Db(driver, clk.now), clk, order };
}

describe.each<Wording>(["android", "ios"])("plugin driver, %s wording", (w) => {
  it("makes the connection of meshcom_mc5 unencrypted after the secret setup, under the lock", async () => {
    const p = new FakePlugin(w);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const events: string[] = [];
    const { db } = setup(p, { ready: async () => {
      events.push("ready wait");
      await gate;
      events.push("ready done");
    } });
    const first = db.xids.add(1, T0);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.creates).toBe(0); // nothing made while the setup of the secrets runs
    release();
    await first;
    expect(events).toEqual(["ready wait", "ready done"]);
    expect(p.creates).toBe(1);
    expect(Array.from(p.native)).toEqual([MC5_DB_NAME]);
    expect(await db.xids.recent(0)).toEqual([1]);
  });

  it("uses the connection that is there, makes it once", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    await db.xids.add(2, T0 + 1);
    await Promise.all([db.xids.recent(0), db.xids.recent(0)]);
    expect(p.creates).toBe(1);
  });

  it("reopens when a consistency check dropped everything (JS list empty), data is still there", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    p.dropAll();
    expect(await db.xids.recent(0)).toEqual([1]);
    expect(p.creates).toBe(2);
  });

  it("reopens when native lost the connection but the JS list still has it (retry once)", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    p.loseNative();
    await db.xids.add(2, T0 + 1);
    expect(await db.xids.recent(0)).toEqual([1, 2]);
    expect(p.creates).toBe(2);
  });

  it("closes the connection of the last run of the web view and makes it again", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    p.reloadWebView();
    expect(await db.xids.recent(0)).toEqual([1]);
    expect(p.log).toContain("close " + MC5_DB_NAME);
  });

  it("an interrupted transaction (connection lost in the middle) runs again from the start and the object is whole", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    const o = obj(1000, { seed: 21 });
    await feed(db, o);
    let cut = true;
    const file = p.files.get(MC5_DB_NAME)!;
    const prepare = file.prepare.bind(file);
    file.prepare = ((sql: string) => {
      if (cut && sql.startsWith("DELETE FROM parts")) {
        cut = false;
        p.loseNative(); // the connection goes after the object row was written, before the commit
        throw p.noConn(MC5_DB_NAME);
      }
      return prepare(sql);
    }) as typeof file.prepare;
    const id = await db.blocks.finish(o.key);
    expect(cut).toBe(false); // the connection was cut
    expect(p.creates).toBe(2);
    expect(id).toEqual(expect.any(Number));
    expect(await db.objects.data(id!)).toEqual(o.data);
    expect(file.prepare("SELECT COUNT(*) AS n FROM objects").get()).toEqual({ n: 1 });
    const map = await db.blocks.open(o.key, o.meta);
    expect(bit(map!, blocksOf(o) - 1)).toBe(1);
  });

  it("an error that is not a lost connection is not retried", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    await expect(db.xids.add(2 ** 40, T0)).rejects.toThrow(/bad transfer number/);
    expect(p.creates).toBe(1);
  });

  it("native lost the connection and isDBOpen answers false instead of throwing: open() fails, it is made again", async () => {
    const p = new FakePlugin(w);
    p.isDbOpenThrows = false;
    const { db } = setup(p);
    await db.xids.add(1, T0);
    p.loseNative();
    expect(await db.xids.recent(0)).toEqual([1]);
    expect(p.creates).toBe(2);
  });

  it("native lost the connection while the JS list still has it: the first call after it makes it again, once", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    await db.xids.add(1, T0);
    p.loseNative();
    expect(p.js.has(MC5_DB_NAME)).toBe(true);
    await Promise.all([db.xids.add(2, T0 + 1), db.xids.recent(0)]);
    expect(p.creates).toBe(2);
    expect(await db.xids.recent(0)).toEqual([1, 2]);
  });

  it("creates, retrieves and opens only while the connection lock is free", async () => {
    const p = new FakePlugin(w);
    const { db } = setup(p);
    let free: () => void = () => undefined;
    const held = withConnLock(() => new Promise<void>((r) => {
      free = r;
    }));
    const first = db.xids.add(1, T0);
    await new Promise((r) => setTimeout(r, 20));
    expect(p.creates).toBe(0); // another job of the plugin (a consistency check) holds the lock
    free();
    await held;
    await first;
    expect(p.creates).toBe(1);
  });
});

describe("lost connection wording", () => {
  it("knows the errors of Android, iOS and the web side of the plugin", () => {
    for (const w of ["android", "ios"] as const) {
      const p = new FakePlugin(w);
      expect(isGone(p.noConn("x"))).toBe(true);
    }
    expect(isGone("Connection to meshcom_mc5 not available")).toBe(true);
    expect(isGone("Database meshcom_mc5 not opened or in read-only")).toBe(true);
    expect(isGone(new Error("No available connection for database x"))).toBe(true);
    expect(isGone("database x not opened")).toBe(true);
    expect(isGone("Database not opened")).toBe(true);
    expect(isGone("Connection x does not exist")).toBe(true);
    expect(isGone("Connection x is undefined")).toBe(true);
    expect(isGone(new Error("UNIQUE constraint failed"))).toBe(false);
    expect(isGone(new Error("database is locked"))).toBe(false);
    expect(isGone(new Error("Connection x already exists"))).toBe(false);
  });
});
