// BlockStore of Mc5Db on a real SQLite (node:sqlite): each rule of the header of src/mc5/transferIn.ts and of the brief.
import { describe, expect, it } from "vitest";
import { Kind } from "../mc5/types";
import { DAY_MS } from "./mc5/driver";
import { bit, blockOf, blocksOf, bytes, clock, begin, feed, obj, rig, T0 } from "./mc5/testKit";
import { sqliteTestDriver } from "./mc5/sqliteTestDriver";
import { Mc5Db } from "./Mc5Db";

describe("open and put", () => {
  it("answers an empty 32 byte map for a new object, then the blocks that are stored", async () => {
    const { db } = rig();
    const o = obj(1000);
    const map = await db.blocks.open(o.key, o.meta);
    expect(map).toHaveLength(32);
    expect(Array.from(map ?? [])).toEqual(new Array(32).fill(0));
    await db.blocks.put(o.key, 0, blockOf(o, 0));
    await db.blocks.put(o.key, 9, blockOf(o, 9));
    const again = await db.blocks.open(o.key, o.meta);
    expect(again).not.toBeNull();
    expect([bit(again!, 0), bit(again!, 1), bit(again!, 9)]).toEqual([1, 0, 1]);
  });

  it("put twice for one block is harmless", async () => {
    const { db, drv } = rig();
    const o = obj(250);
    await db.blocks.open(o.key, o.meta);
    await db.blocks.put(o.key, 1, blockOf(o, 1));
    await db.blocks.put(o.key, 1, blockOf(o, 1));
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM part_blocks").get()).toEqual({ n: 1 });
  });

  it("refuses blocks that do not fit and a block of an unknown key", async () => {
    const { db } = rig();
    const o = obj(250);
    await db.blocks.open(o.key, o.meta);
    await expect(db.blocks.put(o.key, 3, new Uint8Array(1))).rejects.toThrow(/outside/);
    await expect(db.blocks.put(o.key, 2, new Uint8Array(100))).rejects.toThrow(/wrong length/);
    await expect(db.blocks.put(o.key, -1, new Uint8Array(100))).rejects.toThrow();
    await expect(db.blocks.put({ ...o.key, xid: 99 }, 0, new Uint8Array(100))).rejects.toThrow(/no open part/);
  });

  it("refuses offers with bad key or meta (null, nothing stored)", async () => {
    const { db, drv } = rig();
    const o = obj(250);
    await db.blocks.open(obj(100, { xid: 5, seed: 5 }).key, obj(100).meta); // makes the tables
    for (const bad of [
      { key: { ...o.key, sender: "" }, meta: o.meta }, { key: { ...o.key, sender: "A".repeat(65) }, meta: o.meta },
      { key: { ...o.key, sender: "A\u0000B" }, meta: o.meta }, { key: { ...o.key, digestHex: "xyz" }, meta: o.meta },
      { key: { ...o.key, xid: -1 }, meta: o.meta }, { key: o.key, meta: { ...o.meta, size: 0 } },
      { key: o.key, meta: { ...o.meta, blockLength: 181 } }, { key: o.key, meta: { ...o.meta, blockLength: 0 } },
      { key: o.key, meta: { ...o.meta, size: 256 * 100, blockLength: 100 } }, { key: o.key, meta: { ...o.meta, kind: 9 as Kind } },
    ]) expect(await db.blocks.open(bad.key, bad.meta)).toBeNull();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get()).toEqual({ n: 1 });
  });

  it("cleans the name and stores values as parameters (a quote in a name does not break anything)", async () => {
    const { db, drv } = rig();
    const o = obj(150, { sender: "O'BRIEN\"; DROP TABLE parts;--", name: "a/b\\c'd\u0007" });
    expect(await db.blocks.open(o.key, o.meta)).not.toBeNull();
    expect(drv.raw.prepare("SELECT name FROM parts").get()).toEqual({ name: "a_b_c'd" });
    expect(drv.statements.every((s) => !s.includes("BRIEN") && !s.includes("a_b"))).toBe(true);
  });
});

describe("finish", () => {
  it("stores the object byte for byte (25 kB) and gives the same id every time", async () => {
    const { db } = rig();
    const o = obj(25_000, { bl: 180, seed: 77 });
    await feed(db, o);
    const id = await db.blocks.finish(o.key);
    expect(id).toEqual(expect.any(Number));
    expect(await db.blocks.finish(o.key)).toBe(id);
    expect(await db.objects.data(id!)).toEqual(o.data);
    const [info] = await db.objects.list("DK5EN-1");
    expect(info).toMatchObject({ id, direction: 1, peer: "DK5EN-1", kind: Kind.image, size: 25_000, name: "pic.jpg", seen: false });
  });

  it("wrong digest: null, the parts are gone, a new offer starts again", async () => {
    const { db, drv } = rig();
    const o = obj(300);
    const bad = { ...o, key: { ...o.key, digestHex: "0".repeat(16) } };
    await feed(db, bad);
    expect(await db.blocks.finish(bad.key)).toBeNull();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get()).toEqual({ n: 0 });
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM part_blocks").get()).toEqual({ n: 0 });
    expect(Array.from((await db.blocks.open(bad.key, bad.meta)) ?? [1])).toEqual(new Array(32).fill(0));
  });

  it("missing blocks: throws and keeps what is there; no part: null", async () => {
    const { db } = rig();
    const o = obj(300);
    await feed(db, o, [0, 1]);
    await expect(db.blocks.finish(o.key)).rejects.toThrow(/missing/);
    await db.blocks.put(o.key, 2, blockOf(o, 2));
    expect(await db.blocks.finish(o.key)).toEqual(expect.any(Number));
    expect(await db.blocks.finish(obj(300, { xid: 8 }).key)).toBeNull();
  });

  it("a damaged block row is not taken for data: null, part removed", async () => {
    const { db, drv } = rig();
    const o = obj(300);
    await feed(db, o);
    drv.raw.prepare("UPDATE part_blocks SET data = 'not base64!' WHERE idx = 1").run();
    expect(await db.blocks.finish(o.key)).toBeNull();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get()).toEqual({ n: 0 });
  });

  it("an interrupted finish leaves the blocks and no half object; the next finish works", async () => {
    const { db, drv } = rig();
    const o = obj(1000);
    await feed(db, o);
    drv.fail = (sql) => {
      if (sql.startsWith("DELETE FROM parts")) throw new Error("connection lost");
    };
    await expect(db.blocks.finish(o.key)).rejects.toThrow(/connection lost/);
    drv.fail = null;
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM objects").get()).toEqual({ n: 0 });
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM part_blocks").get()).toEqual({ n: blocksOf(o) });
    const id = await db.blocks.finish(o.key);
    expect(id).toEqual(expect.any(Number));
    expect(await db.objects.data(id!)).toEqual(o.data);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM objects").get()).toEqual({ n: 1 });
  });

  it("a finished key answers the full map and the same id after an app restart", async () => {
    const drv = sqliteTestDriver();
    const clk = clock();
    const o = obj(950, { seed: 5 });
    const first = new Mc5Db(drv, clk.now);
    await feed(first, o);
    const id = await first.blocks.finish(o.key);
    const second = new Mc5Db(drv, clk.now); // new instance on the same database file
    const map = await second.blocks.open(o.key, o.meta);
    for (let i = 0; i < blocksOf(o); i += 1) expect(bit(map!, i)).toBe(1);
    expect(bit(map!, blocksOf(o))).toBe(0);
    expect(await second.blocks.finish(o.key)).toBe(id);
    await second.blocks.put(o.key, 0, blockOf(o, 0)); // a late repeat of a block is not an error
    expect(await second.objects.list()).toHaveLength(1);
  });

  it("a finished key offered with another size is refused", async () => {
    const { db } = rig();
    const o = obj(300);
    await feed(db, o);
    await db.blocks.finish(o.key);
    expect(await db.blocks.open(o.key, { ...o.meta, size: 301 })).toBeNull();
  });
});

describe("deleted object", () => {
  it("offered again within 24 hours: full map, old id, no new object; after 24 hours it is new", async () => {
    const { db, clk } = rig();
    const o = obj(500);
    await feed(db, o);
    const id = (await db.blocks.finish(o.key))!;
    expect(await db.objects.remove(id)).toBe(true);
    clk.t += DAY_MS - 1000;
    const map = await db.blocks.open(o.key, o.meta);
    for (let i = 0; i < blocksOf(o); i += 1) expect(bit(map!, i)).toBe(1);
    await db.blocks.put(o.key, 0, blockOf(o, 0));
    expect(await db.blocks.finish(o.key)).toBe(id);
    expect(await db.objects.list()).toEqual([]);
    expect(await db.objects.data(id)).toBeNull();
    clk.t += 2000;
    expect(Array.from((await db.blocks.open(o.key, o.meta)) ?? [1])).toEqual(new Array(32).fill(0));
    await feed(db, o);
    const id2 = await db.blocks.finish(o.key);
    expect(id2).not.toBe(id);
    expect(id2).toBeGreaterThan(id);
  });

  it("the offer of a deleted key with another size is a new object (the tombstone goes)", async () => {
    const { db } = rig();
    const o = obj(500);
    await feed(db, o);
    await db.objects.remove((await db.blocks.finish(o.key))!);
    const map = await db.blocks.open(o.key, { ...o.meta, size: 501 });
    expect(Array.from(map ?? [1])).toEqual(new Array(32).fill(0));
  });

  it("drop() removes parts, blocks and the tombstone but not a finished object", async () => {
    const { db, drv } = rig();
    const a = obj(300, { xid: 1 });
    const b = obj(300, { xid: 2, seed: 9 });
    await feed(db, a, [0, 1]);
    await db.blocks.drop(a.key);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM part_blocks").get()).toEqual({ n: 0 });
    await feed(db, b);
    const id = await db.blocks.finish(b.key);
    await db.blocks.drop(b.key);
    expect(await db.objects.list()).toHaveLength(1);
    await db.objects.remove(id!);
    await db.blocks.drop(b.key);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM tombstones").get()).toEqual({ n: 0 });
  });
});

describe("limits", () => {
  it("per sender: 10 objects in 24 hours, the 11th is refused; a resume does not count twice; other senders are free", async () => {
    const { db, clk } = rig();
    const list = Array.from({ length: 11 }, (_, i) => obj(100, { xid: i + 1, seed: i + 100 }));
    for (let i = 0; i < 10; i += 1) expect(await begin(db, list[i])).not.toBeNull();
    expect(await db.blocks.open(list[10].key, list[10].meta)).toBeNull();
    expect(await db.blocks.open(list[0].key, list[0].meta)).not.toBeNull(); // resume
    expect(await db.blocks.open(list[10].key, list[10].meta)).toBeNull();
    const other = obj(100, { sender: "DL1ABC", xid: 50, seed: 3 });
    expect(await db.blocks.open(other.key, other.meta)).not.toBeNull();
    clk.t += DAY_MS + 1;
    expect(await db.blocks.open(list[10].key, list[10].meta)).not.toBeNull();
  });

  it("per sender: 250 kB in 24 hours, cancel and offer again does not help", async () => {
    const { db } = rig({ limits: { perSenderObjects: 100 } });
    const sizes = [25_000, 25_000, 25_000, 25_000, 25_000, 25_000, 25_000, 25_000, 25_000, 24_999];
    for (const [i, s] of sizes.entries()) {
      const o = obj(s, { xid: i + 1, bl: 180, seed: i + 300 });
      expect(await begin(db, o)).not.toBeNull();
    }
    const extra = obj(2, { xid: 77, seed: 4 }); // 249,999 + 2 > 250,000
    expect(await db.blocks.open(extra.key, extra.meta)).toBeNull();
    expect(await begin(db, obj(1, { xid: 78, seed: 4 }))).not.toBeNull(); // exactly 250,000
    const first = obj(25_000, { xid: 1, bl: 180, seed: 300 });
    await db.blocks.drop(first.key); // the part is gone but the day still counts
    expect(await db.blocks.open(extra.key, extra.meta)).toBeNull();
    expect(await db.blocks.open(first.key, first.meta)).not.toBeNull(); // same key and size: a resume of that admission
  });

  it("offers without a block, in the name of a station, do not use up its day; only the newest few are kept", async () => {
    const { db, drv, clk } = rig();
    const parts = (): number => (drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get() as { n: number }).n;
    for (let i = 0; i < 40; i += 1) {
      clk.t += 10;
      const o = obj(25_000, { xid: i + 1, seed: i + 100, bl: 180 });
      expect(await db.blocks.open(o.key, o.meta)).not.toBeNull();
    }
    expect(parts()).toBe(10);
    const real = obj(100, { xid: 77, seed: 5 });
    expect(await begin(db, real)).not.toBeNull();
    clk.t += 31 * 60_000;
    const other = obj(100, { sender: "DL1ABC", xid: 50, seed: 3 });
    await db.blocks.open(other.key, other.meta);
    expect(parts()).toBe(2); // the one with a block and the new one
  });

  it("many offers opened before the first block: the limit of the day holds at the first block", async () => {
    const { db } = rig();
    for (let i = 0; i < 9; i += 1) await begin(db, obj(100, { xid: i + 1, seed: i + 100 }));
    const late = Array.from({ length: 5 }, (_, i) => obj(100, { xid: i + 50, seed: i + 200 }));
    for (const o of late) expect(await db.blocks.open(o.key, o.meta)).not.toBeNull();
    await db.blocks.put(late[0].key, 0, blockOf(late[0], 0));
    for (const o of late.slice(1)) await expect(db.blocks.put(o.key, 0, blockOf(o, 0))).rejects.toThrow(/daily limit/);
  });

  it("finished objects count for the day as well", async () => {
    const { db } = rig({ limits: { perSenderObjects: 100, perSenderBytes: 1000 } });
    const a = obj(600, { xid: 1, seed: 1 });
    await feed(db, a);
    await db.blocks.finish(a.key);
    const b = obj(401, { xid: 2, seed: 2 });
    expect(await db.blocks.open(b.key, b.meta)).toBeNull();
  });

  it("in all 50 MB: finish() makes room with the oldest finished object; an offer that cannot fit is refused; running parts stay", async () => {
    const { db, clk, drv } = rig({ limits: { totalBytes: 3000, perSenderBytes: 1e9, perSenderObjects: 1000 } });
    const a = obj(1000, { xid: 1, seed: 1 });
    const b = obj(1000, { xid: 2, seed: 2 });
    await feed(db, a);
    const ida = (await db.blocks.finish(a.key))!;
    clk.t += 10;
    await feed(db, b);
    const idb = (await db.blocks.finish(b.key))!;
    clk.t += 10;
    const c = obj(1500, { xid: 3, seed: 3 });
    expect(await db.blocks.open(c.key, c.meta)).not.toBeNull();
    expect((await db.objects.list()).map((x) => x.id).sort()).toEqual([ida, idb].sort()); // the offer removed nothing
    const e = obj(1600, { xid: 4, seed: 4 }); // more than half of the total for parts: refused, nothing removed for it
    expect(await db.blocks.open(e.key, e.meta)).toBeNull();
    expect((await db.objects.list()).map((x) => x.id).sort()).toEqual([ida, idb].sort());
    for (let i = 0; i < blocksOf(c); i += 1) await db.blocks.put(c.key, i, blockOf(c, i));
    const idc = (await db.blocks.finish(c.key))!; // 2000 + 1500 > 3000: a goes now
    expect((await db.objects.list()).map((x) => x.id).sort()).toEqual([idb, idc].sort());
    expect(await db.objects.data(ida)).toBeNull();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM parts").get()).toEqual({ n: 0 });
    const back = await db.blocks.open(a.key, a.meta); // a was deleted for room: its tombstone answers the full map
    expect(bit(back!, blocksOf(a) - 1)).toBe(1);
    expect(await db.blocks.finish(a.key)).toBe(ida);
  });

  it("parts without progress for 24 hours are removed; progress keeps them", async () => {
    const { db, clk, drv } = rig();
    const a = obj(300, { xid: 1 });
    const b = obj(300, { xid: 2, seed: 8 });
    await feed(db, a, [0]);
    await feed(db, b, [0]);
    clk.t += DAY_MS - 10;
    await db.blocks.put(b.key, 1, blockOf(b, 1));
    clk.t += 20;
    await db.housekeeping();
    expect(drv.raw.prepare("SELECT xid FROM parts").all()).toEqual([{ xid: 2 }]);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM part_blocks").get()).toEqual({ n: 2 });
  });
});

describe("parallel calls", () => {
  it("two opens and many puts at once give one part and a complete object", async () => {
    const { db, drv } = rig();
    const o = obj(2000, { seed: 12 });
    const opens = await Promise.all([db.blocks.open(o.key, o.meta), db.blocks.open(o.key, o.meta)]);
    expect(opens.every((m) => m !== null)).toBe(true);
    await Promise.all(Array.from({ length: blocksOf(o) }, (_, i) => db.blocks.put(o.key, i, blockOf(o, i))));
    const ids = await Promise.all([db.blocks.finish(o.key), db.blocks.finish(o.key)]);
    expect(ids[0]).toBe(ids[1]);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM objects").get()).toEqual({ n: 1 });
    expect(await db.objects.data(ids[0]!)).toEqual(o.data);
  });

  it("a failed call does not block the queue", async () => {
    const { db } = rig();
    const o = obj(300);
    const bad = db.blocks.put(o.key, 0, bytes(100));
    const good = db.blocks.open(o.key, o.meta);
    await expect(bad).rejects.toThrow();
    expect(await good).not.toBeNull();
  });
});

describe("the base time", () => {
  it("is T0 in the test clock", () => expect(clock().now()).toBe(T0));
});
