// Rules of Mc5Db that must fail when the rule is removed: an offer alone removes nothing, room is made in finish(),
// parts are bounded, a part has one shape, a confirmed key stays.
import { describe, expect, it } from "vitest";
import { Kind } from "../mc5/types";
import { DAY_MS } from "./mc5/driver";
import { usedBytes } from "./mc5/objectRows";
import { bit, blockOf, blocksOf, bytes, feed, obj, rig } from "./mc5/testKit";
import type { Rig } from "./mc5/testKit";

type Obj = ReturnType<typeof obj>;

const count = (r: Rig, table: string): number => (r.drv.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const objectBytes = (r: Rig): number => (r.drv.raw.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM objects").get() as { n: number }).n;

async function own(r: Rig, n: number, size: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i += 1) {
    r.clk.t += 10;
    ids.push(await r.db.objects.addSent({ peer: "DL1ABC", ownCall: "DK5EN-1", kind: Kind.file, format: 0, name: `f${i}`, data: bytes(size, i + 1), state: "done" }));
  }
  return ids;
}

describe("an offer alone removes nothing", () => {
  it("40 offers from 4 callsigns without one block leave the 10 own objects; the parts are bounded by half the total", async () => {
    const r = rig({ limits: { totalBytes: 100_000 } });
    const ids = await own(r, 10, 7000);
    const offers: Obj[] = [];
    for (let i = 0; i < 40; i += 1) offers.push(obj(3000, { sender: `DL${i % 4}ABC`, xid: i + 1, seed: i + 50 }));
    const admitted: Obj[] = [];
    for (const o of offers) if ((await r.db.blocks.open(o.key, o.meta)) !== null) admitted.push(o);
    expect((await r.db.objects.list()).map((x) => x.id).sort()).toEqual(ids.sort());
    expect(count(r, "tombstones")).toBe(0);
    expect(admitted).toHaveLength(16); // 16 x 3000 <= 50,000 = half of the total; the 17th is refused, not paid for with objects
    expect(count(r, "parts")).toBe(16);
  });

  it("room is made in finish(), in the same transaction, oldest first; the total holds after every finish", async () => {
    const r = rig({ limits: { totalBytes: 100_000 } });
    const ids = await own(r, 10, 7000);
    const offers = Array.from({ length: 16 }, (_, i) => obj(3000, { sender: `DL${i % 4}ABC`, xid: i + 1, seed: i + 50 }));
    for (const o of offers) await r.db.blocks.open(o.key, o.meta);
    for (const o of offers) {
      for (let b = 0; b < blocksOf(o) / 2; b += 1) await r.db.blocks.put(o.key, b, blockOf(o, b)); // a half-filled part stays
    }
    expect(await usedBytes(r.drv)).toBeLessThanOrEqual(100_000);
    expect(await r.db.objects.list()).toHaveLength(10);
    for (const o of offers) {
      for (let b = Math.ceil(blocksOf(o) / 2); b < blocksOf(o); b += 1) await r.db.blocks.put(o.key, b, blockOf(o, b));
      expect(await r.db.blocks.finish(o.key)).not.toBeNull();
      expect(await usedBytes(r.drv)).toBeLessThanOrEqual(100_000);
    }
    expect(objectBytes(r)).toBeLessThanOrEqual(100_000);
    const left = (await r.db.objects.list()).map((x) => x.id);
    expect(left).not.toContain(ids[0]); // the oldest went in finish()
    expect(left).toContain(ids[9]);
  });

  it("finish() that cannot make room rolls back: nothing is removed and the part stays", async () => {
    const r = rig({ limits: { totalBytes: 4000 } });
    const [a, b, c] = await own(r, 3, 1300);
    const d = obj(1500, { xid: 1, seed: 5 });
    expect(await feed(r.db, d)).not.toBeNull();
    expect(count(r, "objects")).toBe(3); // the offer and its blocks removed nothing
    r.drv.fail = (sql) => {
      if (sql.startsWith("INSERT INTO objects")) throw new Error("disk full");
    };
    await expect(r.db.blocks.finish(d.key)).rejects.toThrow(/disk full/);
    r.drv.fail = null;
    expect((await r.db.objects.list()).map((x) => x.id).sort()).toEqual([a, b, c].sort());
    expect(count(r, "tombstones")).toBe(0);
    expect(count(r, "part_blocks")).toBe(blocksOf(d));
    expect(await r.db.blocks.finish(d.key)).not.toBeNull(); // the next finish does it again: a goes
    expect((await r.db.objects.list()).map((x) => x.id)).not.toContain(a);
  });

  it("finish() refuses when only sent objects that still wait are in the way; the part stays", async () => {
    const r = rig({ limits: { totalBytes: 3000 } });
    const wait = (n: number): Promise<number> =>
      r.db.objects.addSent({ peer: "A", ownCall: "B", kind: Kind.file, format: 0, name: "w", data: bytes(n, n) });
    await wait(1500);
    const d = obj(1000, { xid: 1, seed: 2 });
    expect(await r.db.blocks.open(d.key, d.meta)).not.toBeNull(); // it fits next to the waiting object
    await wait(1000); // another transfer of the user started meanwhile
    await feed(r.db, d);
    await expect(r.db.blocks.finish(d.key)).rejects.toThrow(/room/);
    expect(count(r, "objects")).toBe(2);
    expect(count(r, "parts")).toBe(1);
  });

  it("open() refuses only what could never fit (the waiting sent objects cannot go) and removes nothing", async () => {
    const r = rig({ limits: { totalBytes: 4000 } });
    await r.db.objects.addSent({ peer: "A", ownCall: "B", kind: Kind.file, format: 0, name: "w", data: bytes(3000, 3) });
    await own(r, 1, 500);
    const big = obj(1200, { xid: 1, seed: 1 }); // 4000 - 3000 waiting = 1000 at most
    expect(await r.db.blocks.open(big.key, big.meta)).toBeNull();
    expect(count(r, "objects")).toBe(2);
    expect(count(r, "ledger")).toBe(0);
    const small = obj(900, { xid: 2, seed: 2 });
    expect(await r.db.blocks.open(small.key, small.meta)).not.toBeNull();
  });

  it("parts count with the bytes really stored, not with the announced size", async () => {
    const r = rig();
    await r.db.housekeeping(); // makes the schema
    expect(await usedBytes(r.drv)).toBe(0);
    const o = obj(3000, { seed: 8 });
    await r.db.blocks.open(o.key, o.meta);
    expect(await usedBytes(r.drv)).toBe(0);
    await r.db.blocks.put(o.key, 0, blockOf(o, 0));
    await r.db.blocks.put(o.key, 29, blockOf(o, 29));
    expect(await usedBytes(r.drv)).toBe(200);
    await r.db.blocks.put(o.key, 1, blockOf(o, 1).subarray(0, 100));
    expect(await usedBytes(r.drv)).toBe(300);
    const odd = obj(1001, { xid: 2, seed: 9, bl: 7 }); // a last block of 5 bytes: base64 with padding
    await r.db.blocks.open(odd.key, odd.meta);
    await r.db.blocks.put(odd.key, blocksOf(odd) - 1, blockOf(odd, blocksOf(odd) - 1));
    expect(await usedBytes(r.drv)).toBe(300 + 1001 - 7 * (blocksOf(odd) - 1));
  });

  it("parts of a stopped transfer go after 24 hours and free the share", async () => {
    const r = rig({ limits: { totalBytes: 10_000 } });
    const list = Array.from({ length: 6 }, (_, i) => obj(1000, { sender: `S${i}`, xid: i + 1, seed: i + 1 }));
    for (const o of list.slice(0, 5)) expect(await r.db.blocks.open(o.key, o.meta)).not.toBeNull();
    expect(await r.db.blocks.open(list[5].key, list[5].meta)).toBeNull(); // 5 x 1000 = half of the total
    await r.db.blocks.drop(list[0].key);
    expect(await r.db.blocks.open(list[5].key, list[5].meta)).not.toBeNull();
    r.clk.t += DAY_MS + 1;
    await r.db.housekeeping();
    expect(count(r, "parts")).toBe(0);
  });
});

describe("a part has one shape", () => {
  it("open() with another size, block length or kind is refused and the part keeps its blocks", async () => {
    const r = rig();
    const o = obj(500, { seed: 4 });
    await feed(r.db, o, [0, 1]);
    for (const m of [{ ...o.meta, size: 501 }, { ...o.meta, blockLength: 50 }, { ...o.meta, kind: Kind.voice }]) {
      expect(await r.db.blocks.open(o.key, m)).toBeNull();
    }
    expect(count(r, "parts")).toBe(1);
    const map = await r.db.blocks.open(o.key, o.meta);
    expect([bit(map!, 0), bit(map!, 1), bit(map!, 2)]).toEqual([1, 1, 0]);
  });
});

describe("keys", () => {
  const body = (i: number): Uint8Array => bytes(101, i);

  it("a confirmed body is never pushed out by a new one of the callsign", async () => {
    const r = rig();
    for (let i = 1; i <= 4; i += 1) await r.db.keys.put("DL1ABC", body(i), i);
    await r.db.keys.setConfirmed("DL1ABC", body(1), true); // the oldest
    expect(await r.db.keys.put("DL1ABC", body(5), 5)).toBe(true);
    expect((await r.db.keys.list("DL1ABC")).map((k) => k.heardAt)).toEqual([1, 3, 4, 5]); // 2 went, not 1
  });

  it("a confirmed body is never pushed out when the 500 are full, and a new one is refused when all are confirmed", async () => {
    const r = rig();
    for (let i = 0; i < 500; i += 1) await r.db.keys.put(`C${i}`, body(i + 1), i);
    await r.db.keys.setConfirmed("C0", body(1), true);
    expect(await r.db.keys.put("NEW", body(999), 999)).toBe(true);
    expect((await r.db.keys.list("C0")).map((k) => k.confirmed)).toEqual([true]);
    expect(await r.db.keys.list("C1")).toEqual([]); // the oldest unconfirmed went
    for (const k of await r.db.keys.list()) await r.db.keys.setConfirmed(k.call, k.body, true);
    expect(await r.db.keys.put("LATE", body(1000), 1000)).toBe(false);
    expect(await r.db.keys.list("LATE")).toEqual([]);
    expect(await r.db.keys.list()).toHaveLength(500);
  });
});
