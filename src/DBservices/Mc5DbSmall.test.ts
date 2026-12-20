// Xids, texts, marks and keys of Mc5Db on a real SQLite, and the base64 helper.
import { describe, expect, it } from "vitest";
import { ID_MASK } from "../mc5/proof";
import type { ProofMark } from "../mc5/types";
import { b64ToBytes, bytesToB64 } from "./mc5/b64";
import { DAY_MS } from "./mc5/driver";
import { markRank } from "./mc5/marks";
import { bytes, rig } from "./mc5/testKit";
import { sqliteTestDriver } from "./mc5/sqliteTestDriver";
import { Mc5Db } from "./Mc5Db";

describe("base64", () => {
  it("round-trips every length and equals Buffer", () => {
    for (let n = 0; n < 300; n += 1) {
      const b = bytes(n, n + 1);
      const t = bytesToB64(b);
      expect(t).toBe(Buffer.from(b).toString("base64"));
      expect(b64ToBytes(t)).toEqual(b);
    }
    const big = bytes(1_000_000, 9);
    expect(b64ToBytes(bytesToB64(big))).toEqual(big);
  });

  it("refuses text that is not canonical base64", () => {
    for (const bad of ["A", "AAA", "AA=A", "AB==", "AAB=", "A!AA", "AAAA====", "=AAA", "ÄAAA", " AAA"]) expect(b64ToBytes(bad)).toBeNull();
  });
});

describe("xids", () => {
  it("kept across a restart, recent() by time, old rows removed", async () => {
    const drv = sqliteTestDriver();
    const a = rig({}, drv);
    await a.db.xids.add(1, a.clk.t - 4_000_000);
    await a.db.xids.add(2, a.clk.t - 500_000);
    await a.db.xids.add(3, a.clk.t);
    await a.db.xids.add(3, a.clk.t); // twice is one
    const b = rig({}, drv, a.clk);
    expect(await b.db.xids.recent(a.clk.t - 600_000)).toEqual([2, 3]);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM xids").get()).toEqual({ n: 2 }); // 1 is older than an hour
    await expect(b.db.xids.add(-1, 0)).rejects.toThrow();
    await expect(b.db.xids.add(2 ** 40, 0)).rejects.toThrow();
  });
});

describe("texts", () => {
  const base = { ref: 5, state: "waiting" as const, reason: null, dst: "DL1ABC", text: "hello 'x'; --", priority: 1 as const, sign: true, msgId: null };

  it("add, update, list (by chat, oldest first), remove", async () => {
    const { db, clk } = rig();
    const a = await db.texts.add({ ...base, at: clk.t });
    const b = await db.texts.add({ ...base, dst: "OE1XYZ", at: clk.t + 5 });
    const c = await db.texts.add({ ...base, at: clk.t + 9, sign: false, priority: 0 });
    expect((await db.texts.list()).map((x) => x.id)).toEqual([a, b, c]);
    expect((await db.texts.list("DL1ABC")).map((x) => x.id)).toEqual([a, c]);
    expect((await db.texts.list())[0]).toEqual({ id: a, ...base, at: clk.t });
    expect(await db.texts.update(a, { state: "not_sent", reason: "timeout", msgId: 0x1234 })).toBe(true);
    expect((await db.texts.list())[0]).toMatchObject({ state: "not_sent", reason: "timeout", msgId: 0x1234, text: base.text });
    expect(await db.texts.update(c, { sign: true })).toBe(true);
    expect((await db.texts.list())[2].sign).toBe(true);
    expect(await db.texts.update(999, { state: "sent" })).toBe(false);
    expect(await db.texts.remove(b)).toBe(true);
    expect(await db.texts.remove(b)).toBe(false);
  });

  it("save keeps the id of the entry, for a new one and for a change", async () => {
    const { db, clk } = rig();
    const e = { id: 7, ref: 9, state: "waiting" as const, reason: null, dst: "*", text: "hi", priority: 1 as const, sign: true, at: clk.t, msgId: null };
    await db.texts.save(e);
    await db.texts.save({ ...e, state: "sent", msgId: 5 });
    expect(await db.texts.list()).toEqual([{ ...e, state: "sent", msgId: 5 }]);
    await expect(db.texts.save({ ...e, id: 0 })).rejects.toThrow("id");
  });

  it("deletes what is older than 3 days; refuses oversize and unknown values; skips a broken row", async () => {
    const { db, clk, drv } = rig();
    const old = await db.texts.add({ ...base, at: clk.t - 3 * DAY_MS - 1 });
    const fresh = await db.texts.add({ ...base, at: clk.t - 3 * DAY_MS + 1000 });
    expect((await db.texts.list()).map((x) => x.id)).toEqual([fresh]);
    expect(old).toBeLessThan(fresh);
    clk.t += 5000;
    expect(await db.texts.prune()).toBe(1);
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM texts").get()).toEqual({ n: 0 });
    await expect(db.texts.add({ ...base, text: "x".repeat(2401), at: clk.t })).rejects.toThrow();
    await expect(db.texts.add({ ...base, dst: "x".repeat(65), at: clk.t })).rejects.toThrow();
    await expect(db.texts.add({ ...base, state: "bogus" as "sent", at: clk.t })).rejects.toThrow();
    await expect(db.texts.add({ ...base, priority: 3 as 2, at: clk.t })).rejects.toThrow();
    const ok = await db.texts.add({ ...base, at: clk.t });
    const bad = await db.texts.add({ ...base, at: clk.t });
    drv.raw.prepare("UPDATE texts SET state = 'zzz' WHERE id = ?").run(bad);
    expect((await db.texts.list()).map((x) => x.id)).toEqual([ok]);
  });
});

describe("marks", () => {
  const m = (state: ProofMark["state"], old = false, over: Partial<ProofMark> = {}): ProofMark => ({
    call: "DL1ABC", msgId: 0x1234, hashHex: "0123456789abcdef", state, old, keyNumberHex: "aabbccdd", at: 1000, ...over,
  });

  it("ranks like ProofBook", () => {
    const order = [markRank("confirmed", false), markRank("wrong_key", false), markRank("signed_unknown", false), markRank("signed_unknown", true), markRank("not_signed", false)];
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it("a better state is never overwritten by a worse one, except by wrong_key", async () => {
    const { db } = rig();
    expect(await db.marks.upsert(m("not_signed", false, { keyNumberHex: "" }))).toBe(true);
    expect(await db.marks.upsert(m("signed_unknown", true))).toBe(true); // better than not_signed
    expect(await db.marks.upsert(m("signed_unknown", false))).toBe(true);
    expect(await db.marks.upsert(m("confirmed"))).toBe(true);
    expect(await db.marks.upsert(m("signed_unknown"))).toBe(false);
    expect(await db.marks.upsert(m("signed_unknown", true))).toBe(false);
    expect(await db.marks.upsert(m("not_signed", false, { keyNumberHex: "" }))).toBe(false);
    expect((await db.marks.list("DL1ABC", [0x1234]))[0].state).toBe("confirmed");
    expect(await db.marks.upsert(m("confirmed", false, { at: 2000 }))).toBe(true); // equal: refreshed
    expect((await db.marks.list("DL1ABC", [0x1234]))[0].at).toBe(2000);
    expect(await db.marks.upsert(m("wrong_key", false, { at: 3000 }))).toBe(true); // a revocation wins
    expect(await db.marks.upsert(m("signed_unknown"))).toBe(false); // and stays
    expect(await db.marks.upsert(m("confirmed"))).toBe(true); // confirmed is still the best
  });

  it("is keyed by callsign, masked id and hash; ids that differ only in bits 10 and 11 are one", async () => {
    const { db } = rig();
    await db.marks.upsert(m("confirmed"));
    await db.marks.upsert(m("signed_unknown", false, { hashHex: "ffffffffffffffff" }));
    await db.marks.upsert(m("not_signed", false, { call: "DK5EN-1", keyNumberHex: "" }));
    await db.marks.upsert(m("confirmed", false, { msgId: 0x1234 | 0xc00 }));
    expect(((0x1234 | 0xc00) & ID_MASK) >>> 0).toBe(0x1234 & ID_MASK);
    const rows = await db.marks.list("DL1ABC", [0x1234, 0x1234 | 0x400, 0x9999]);
    expect(rows.map((r) => r.hashHex).sort()).toEqual(["0123456789abcdef", "ffffffffffffffff"]);
    expect(rows[0].msgId).toBe(0x1234 & ID_MASK);
    expect(await db.marks.list("DK5EN-1", [0x1234])).toHaveLength(1);
    expect(await db.marks.list("NOBODY", [0x1234])).toEqual([]);
  });

  it("lists many ids (chunked), skips broken rows, refuses junk, removeAll and prune", async () => {
    const { db, drv, clk } = rig();
    for (let i = 0; i < 450; i += 1) await db.marks.upsert(m("signed_unknown", false, { msgId: i * 4096 }));
    expect(await db.marks.list("DL1ABC", Array.from({ length: 450 }, (_, i) => i * 4096))).toHaveLength(450);
    expect(await db.marks.list("DL1ABC", Array.from({ length: 900 }, (_, i) => i * 4096))).toHaveLength(450); // 500 ids at most
    drv.raw.prepare("UPDATE marks SET state = 'bogus' WHERE msg_id = 0").run();
    expect(await db.marks.list("DL1ABC", [0])).toEqual([]);
    for (const bad of [m("confirmed", false, { hashHex: "xx" }), m("confirmed", false, { call: "" }), m("confirmed", false, { keyNumberHex: "zz" }), m("confirmed", false, { msgId: -1 })]) {
      await expect(db.marks.upsert(bad)).rejects.toThrow();
    }
    clk.t += 31 * DAY_MS;
    await db.marks.upsert(m("confirmed", false, { msgId: 77 * 4096, at: 5 }));
    await db.housekeeping();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM marks").get()).toEqual({ n: 1 });
    await db.marks.removeAll();
    expect(drv.raw.prepare("SELECT COUNT(*) AS n FROM marks").get()).toEqual({ n: 0 });
  });
});

describe("keys", () => {
  it("put, list, setConfirmed (one per callsign), remove; the body comes back byte for byte", async () => {
    const { db } = rig();
    const k1 = bytes(101, 1);
    const k2 = bytes(101, 2);
    expect(await db.keys.put("DL1ABC", k1, 100)).toBe(true);
    expect(await db.keys.put("DL1ABC", k2, 200)).toBe(true);
    expect(await db.keys.put("DL1ABC", k1, 300)).toBe(true); // heard again
    expect(await db.keys.list("DL1ABC")).toEqual([
      { call: "DL1ABC", body: k2, heardAt: 200, confirmed: false },
      { call: "DL1ABC", body: k1, heardAt: 300, confirmed: false },
    ]);
    expect(await db.keys.setConfirmed("DL1ABC", k1, true)).toBe(true);
    expect(await db.keys.setConfirmed("DL1ABC", k2, true)).toBe(true);
    expect((await db.keys.list()).map((r) => r.confirmed)).toEqual([true, false]);
    expect(await db.keys.put("DL1ABC", k2, 400)).toBe(true);
    expect((await db.keys.list("DL1ABC"))[1]).toMatchObject({ body: k2, confirmed: true, heardAt: 400 });
    expect(await db.keys.setConfirmed("DL1ABC", bytes(101, 3), true)).toBe(false);
    expect(await db.keys.remove("DL1ABC", k1)).toBe(true);
    expect(await db.keys.remove("DL1ABC", k1)).toBe(false);
    expect(await db.keys.list("NOBODY")).toEqual([]);
  });

  it("only 101 bytes; 4 per callsign (oldest unconfirmed goes, refused when all are confirmed); 500 in all", async () => {
    const { db } = rig();
    await expect(db.keys.put("DL1ABC", bytes(100), 1)).rejects.toThrow(/101/);
    await expect(db.keys.put("", bytes(101), 1)).rejects.toThrow();
    for (let i = 1; i <= 4; i += 1) await db.keys.put("DL1ABC", bytes(101, i), i);
    expect(await db.keys.put("DL1ABC", bytes(101, 5), 5)).toBe(true);
    expect((await db.keys.list("DL1ABC")).map((r) => r.heardAt)).toEqual([2, 3, 4, 5]);
    for (const i of [2, 3, 4, 5]) {
      await db.keys.setConfirmed("DL1ABC", bytes(101, i), true); // only the last stays confirmed
    }
    expect(await db.keys.put("DL1ABC", bytes(101, 6), 6)).toBe(true); // 2, 3, 4 are not confirmed
    const { db: db2 } = rig();
    for (let i = 0; i < 500; i += 1) await db2.keys.put(`C${i}`, bytes(101, i + 1), i);
    expect(await db2.keys.put("NEW", bytes(101, 999), 999)).toBe(true);
    expect(await db2.keys.list()).toHaveLength(500);
    expect((await db2.keys.list("C0"))).toEqual([]); // the oldest went
  });

  it("a damaged body row is left out of the list", async () => {
    const { db, drv } = rig();
    await db.keys.put("DL1ABC", bytes(101, 1), 1);
    await db.keys.put("DL1ABC", bytes(101, 2), 2);
    drv.raw.prepare("UPDATE heard_keys SET body = 'AAAA' WHERE heard = 1").run();
    expect(await db.keys.list()).toHaveLength(1);
  });

  it("keeps rows across a restart and holds no private key column", async () => {
    const drv = sqliteTestDriver();
    await new Mc5Db(drv).keys.put("DL1ABC", bytes(101, 7), 5);
    expect(await new Mc5Db(drv).keys.list()).toHaveLength(1);
    const cols = (drv.raw.prepare("PRAGMA table_info(heard_keys)").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(["call", "body", "heard", "confirmed"]);
  });
});
