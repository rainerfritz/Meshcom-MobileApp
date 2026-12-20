// Objects, retention and upgrade of Mc5Db on a real SQLite.
import { describe, expect, it } from "vitest";
import { Kind } from "../mc5/types";
import { DAY_MS } from "./mc5/driver";
import { migrate, MIGRATIONS, readVersion, SCHEMA_VERSION } from "./mc5/schema";
import { feed, obj, rig, bytes } from "./mc5/testKit";
import { sqliteTestDriver } from "./mc5/sqliteTestDriver";
import { Mc5Db } from "./Mc5Db";

async function receive(db: Mc5Db, o: ReturnType<typeof obj>): Promise<number> {
  await feed(db, o);
  return (await db.blocks.finish(o.key))!;
}

describe("sent objects", () => {
  it("addSent stores data and transfer state; the list has no data; state changes", async () => {
    const { db } = rig();
    const data = bytes(25_000, 3);
    const id = await db.objects.addSent({ peer: "DL1ABC", ownCall: "DK5EN-1", kind: Kind.file, format: 0, name: "a/b.txt", data });
    const [row] = await db.objects.list("DL1ABC");
    expect(row).toEqual({
      id, direction: 0, peer: "DL1ABC", ownCall: "DK5EN-1", kind: Kind.file, format: 0, name: "a_b.txt", size: 25_000,
      at: expect.any(Number), seen: true, state: "waiting", reason: 0,
    });
    expect("data" in row).toBe(false);
    expect(await db.objects.setSentState(id, "failed", 6)).toBe(true);
    expect((await db.objects.list())[0]).toMatchObject({ state: "failed", reason: 6 });
    expect(await db.objects.data(id)).toEqual(data);
    expect(await db.objects.setSentState(9999, "done", 0)).toBe(false);
    for (const s of ["waiting", "done", "failed", "cancelled"] as const) expect(await db.objects.setSentState(id, s, 0)).toBe(true);
  });

  it("refuses bad input", async () => {
    const { db } = rig();
    const ok = { peer: "A", ownCall: "B", kind: Kind.image, format: 1, name: "x", data: bytes(5) };
    await expect(db.objects.addSent({ ...ok, data: new Uint8Array(0) })).rejects.toThrow();
    await expect(db.objects.addSent({ ...ok, peer: "" })).rejects.toThrow();
    await expect(db.objects.addSent({ ...ok, kind: 7 as Kind })).rejects.toThrow();
    await expect(db.objects.addSent({ ...ok, data: new Uint8Array(100_001) })).rejects.toThrow();
  });
});

describe("list, seen, remove", () => {
  it("filters by peer and own call; unseen counts and markSeen follow incoming objects only", async () => {
    const { db, clk } = rig();
    db.setOwnCall("DK5EN-1");
    const a = await receive(db, obj(300, { sender: "DL1ABC", xid: 1, seed: 1 }));
    clk.t += 10;
    const b = await receive(db, obj(300, { sender: "DL1ABC", xid: 2, seed: 2 }));
    clk.t += 10;
    const c = await receive(db, obj(300, { sender: "OE1XYZ", xid: 1, seed: 3 }));
    clk.t += 10;
    await db.objects.addSent({ peer: "DL1ABC", ownCall: "DK5EN-1", kind: Kind.image, format: 1, name: "s", data: bytes(10) });
    expect((await db.objects.list()).map((x) => x.id).slice(0, 3)).toEqual([a, b, c]);
    expect((await db.objects.list("DL1ABC")).map((x) => x.peer)).toEqual(["DL1ABC", "DL1ABC", "DL1ABC"]);
    expect(await db.objects.list("DL1ABC", "DK5EN-9")).toEqual([]);
    expect(await db.objects.list(undefined, "DK5EN-1")).toHaveLength(4);
    expect(await db.objects.unseenCounts()).toEqual(new Map([["DL1ABC", 2], ["OE1XYZ", 1]]));
    expect(await db.objects.markSeen(b)).toBe(2); // what came after the last shown object stays unseen
    expect(await db.objects.unseenCounts()).toEqual(new Map([["OE1XYZ", 1]]));
    expect(await db.objects.remove(c)).toBe(true);
    expect(await db.objects.remove(c)).toBe(false);
    expect(await db.objects.unseenCounts()).toEqual(new Map());
  });

  it("closeInterrupted: only own objects that still wait have failed", async () => {
    const { db } = rig();
    const sent = { peer: "DL1ABC", ownCall: "DK5EN-1", kind: Kind.image, format: 1, name: "s", data: bytes(10) };
    await receive(db, obj(300, { xid: 1, seed: 1 }));
    const done = await db.objects.addSent(sent);
    await db.objects.setSentState(done, "refused", 4);
    const open = await db.objects.addSent(sent);
    await db.objects.closeInterrupted(6);
    const all = await db.objects.list();
    expect(all.map((o) => [o.state, o.reason])).toEqual([["done", 0], ["refused", 4], ["failed", 6]]);
    expect(all[2].id).toBe(open);
  });

  it("a broken row does not break the list, data() says null for it", async () => {
    const { db, drv } = rig();
    const a = await receive(db, obj(300, { xid: 1, seed: 1 }));
    const b = await receive(db, obj(300, { xid: 2, seed: 2 }));
    drv.raw.prepare("UPDATE objects SET kind = 99 WHERE id = ?").run(a);
    drv.raw.prepare("UPDATE objects SET data = 'AAAA' WHERE id = ?").run(b);
    expect((await db.objects.list()).map((x) => x.id)).toEqual([b]);
    expect(await db.objects.data(b)).toBeNull();
    expect(await db.objects.data(12345)).toBeNull();
  });
});

describe("housekeeping", () => {
  it("removes what is older than 30 days, oldest first down to 50 MB, and never a running part", async () => {
    const { db, clk, drv } = rig({ limits: { totalBytes: 1500, perSenderBytes: 1e9, perSenderObjects: 100 } });
    const old = await receive(db, obj(500, { xid: 1, seed: 1 }));
    clk.t += 29 * DAY_MS;
    const mid = await receive(db, obj(500, { xid: 2, seed: 2 }));
    clk.t += 2 * DAY_MS; // old is 31 days old
    const part = obj(400, { xid: 3, seed: 3 });
    await feed(db, part, [0]);
    expect(await db.objects.housekeeping()).toBe(1);
    expect((await db.objects.list()).map((x) => x.id)).toEqual([mid]);
    expect(await db.objects.data(old)).toBeNull();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get()).toEqual({ n: 1 });
  });

  it("over the size: the oldest go, sent objects that still wait stay", async () => {
    const drv = sqliteTestDriver();
    const big = rig({}, drv);
    const waiting = await big.db.objects.addSent({ peer: "A", ownCall: "B", kind: Kind.file, format: 0, name: "w", data: bytes(900, 1) });
    big.clk.t += 10;
    const r1 = await receive(big.db, obj(900, { xid: 1, seed: 1 }));
    big.clk.t += 10;
    const r2 = await receive(big.db, obj(900, { xid: 2, seed: 2 }));
    const small = rig({ limits: { totalBytes: 2000 } }, drv, big.clk); // the same database, a lower limit
    expect(await small.db.objects.housekeeping()).toBe(1);
    const ids = (await small.db.objects.list()).map((x) => x.id);
    expect(ids).toEqual([waiting, r2]);
    expect(ids).not.toContain(r1);
    expect(await small.db.objects.housekeeping()).toBe(0);
  });

  it("making room for a new offer removes the oldest finished object, then the next sent one", async () => {
    const { db, clk } = rig({ limits: { totalBytes: 2000, perSenderBytes: 1e9, perSenderObjects: 100 } });
    const r1 = await receive(db, obj(900, { xid: 1, seed: 1 }));
    clk.t += 10;
    const w = await db.objects.addSent({ peer: "A", ownCall: "B", kind: Kind.file, format: 0, name: "w", data: bytes(900, 1) });
    clk.t += 10;
    const r2 = await receive(db, obj(900, { xid: 2, seed: 2 })); // 2700: r1 goes (the waiting one is older than r2 but stays)
    expect((await db.objects.list()).map((x) => x.id)).toEqual([w, r2]);
    expect(r1).toBeLessThan(w);
  });

  it("limits are the ones of the brief by default", async () => {
    const { db } = rig();
    expect(db.objects).toBeDefined();
    const { DEFAULT_LIMITS } = await import("./mc5/core");
    expect(DEFAULT_LIMITS).toMatchObject({ perSenderObjects: 10, perSenderBytes: 250_000, totalBytes: 50_000_000, keepObjectsMs: 30 * DAY_MS, keepTextsMs: 3 * DAY_MS });
  });
});

describe("schema", () => {
  it("a new database gets the last version; the same database opened again keeps its data", async () => {
    const drv = sqliteTestDriver();
    const a = new Mc5Db(drv);
    await a.xids.add(5, Date.now());
    expect(await readVersion(drv)).toBe(SCHEMA_VERSION);
    const b = new Mc5Db(drv);
    expect(await b.xids.recent(0)).toEqual([5]);
  });

  it("upgrades a version 1 database with data to version 2 in one step", async () => {
    const drv = sqliteTestDriver();
    const a = new Mc5Db(drv);
    await a.keys.put("DL1ABC", bytes(101, 4), 1000);
    expect(await readVersion(drv)).toBe(1);
    const steps = [...MIGRATIONS, ["ALTER TABLE heard_keys ADD COLUMN note TEXT"]];
    const b = new Mc5Db(drv, Date.now, { steps });
    expect(await b.keys.list()).toHaveLength(1);
    expect(await readVersion(drv)).toBe(2);
    expect(drv.raw.prepare("SELECT note FROM heard_keys").get()).toEqual({ note: null });
  });

  it("an upgrade that fails leaves the old version and no half change; a newer database is refused", async () => {
    const drv = sqliteTestDriver();
    await new Mc5Db(drv).xids.add(1, 1);
    const broken = [...MIGRATIONS, ["ALTER TABLE xids ADD COLUMN extra TEXT", "ALTER TABLE nonexistent ADD COLUMN x TEXT"]];
    await expect(migrate(drv, broken)).rejects.toThrow();
    expect(await readVersion(drv)).toBe(1);
    expect(drv.raw.prepare("PRAGMA table_info(xids)").all().map((c) => c.name)).toEqual(["xid", "at"]);
    drv.raw.exec("PRAGMA user_version = 9");
    await expect(new Mc5Db(drv).xids.recent(0)).rejects.toThrow(/version 9/);
  });

  it("an upgrade that failed once is tried again by the next call", async () => {
    const drv = sqliteTestDriver();
    let n = 0;
    drv.fail = (sql) => {
      if (sql.startsWith("CREATE TABLE parts") && n++ === 0) throw new Error("disk busy");
    };
    const db = new Mc5Db(drv);
    await expect(db.xids.recent(0)).rejects.toThrow(/disk busy/);
    expect(await db.xids.recent(0)).toEqual([]);
  });
});
