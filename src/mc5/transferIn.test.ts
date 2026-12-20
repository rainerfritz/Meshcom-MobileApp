import { describe, expect, it } from "vitest";
import { Kind } from "./types";
import type { TransferEffect } from "./types";
import { cancelDir, flush, offerFrame, openIn, opsOf, part, rig, rxData, rxState, same, obj, sends, states } from "./transferFake";

const data = rxData;

describe("RX_OFFER", () => {
  it("gets RX_HAVE with all 0 for a new object, then shows accepted", async () => {
    const s = await openIn();
    expect(opsOf(s.first)).toEqual([0x0a]);
    expect(sends(s.first)[0].slice(5)).toEqual(new Uint8Array(32));
    expect(states(s.first)).toEqual(["accepted/0"]);
    expect(s.tr.active()[0]).toMatchObject({ direction: 1, peer: "DL1ABC", total: 3, done: 0 });
  });

  it("gets RX_HAVE with the real map, also on resume after a reconnect", async () => {
    const s = await openIn();
    await s.tr.onFrame(data(s.xid, 1, part(1)));
    s.tr.linkLost();
    const again = await s.tr.onFrame(offerFrame());
    const map = sends(again)[0].slice(5);
    expect([opsOf(again)[0], map[0], map.slice(1).every((b) => b === 0)]).toEqual([0x0a, 0x40, true]);
    expect(s.tr.active()[0].done).toBe(1);
  });

  it("blocked sender, full storage or limit gets CANCEL direction 1 and nothing is shown", async () => {
    const none = (e: TransferEffect[]): void => {
      expect(opsOf(e)).toEqual([0x05]);
      expect(cancelDir(e)).toEqual([1]);
      expect(states(e)).toEqual([]);
    };
    const a = rig({ blocked: new Set(["DL1ABC"]) });
    none(await a.tr.onFrame(offerFrame()));
    expect(a.store.objects.size).toBe(0);
    const b = rig();
    b.store.refuse = true;
    none(await b.tr.onFrame(offerFrame()));
    expect(b.tr.active()).toHaveLength(0);
    const c = rig();
    none(await c.tr.onFrame(offerFrame({ size: 25_001 })));
  });

  it.each([
    ["size 0", { size: 0 }],
    ["size above the limit", { size: 25_001 }],
    ["voice above its limit", { kind: Kind.voice, size: 9_001 }],
    ["unknown kind", { kind: 9 as 1 }],
    ["block length 0", { blockLength: 0 }],
    ["block length above 180", { blockLength: 181 }],
    ["more than 255 blocks", { size: 2_000, blockLength: 7 }],
    ["empty sender", { sender: "" }],
    ["sender of control characters", { sender: "\u0001\u0002" }],
    ["short digest", { digest: new Uint8Array(3) }],
  ])("untrusted offer: %s is refused with CANCEL and nothing is stored or shown", async (_n, over) => {
    const r = rig();
    const e = await r.tr.onFrame(offerFrame(over));
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[0x05], [1], []]);
    expect(r.store.objects.size).toBe(0);
    expect(r.tr.active()).toHaveLength(0);
  });

  it("transfer number 0 gets no answer", async () => {
    expect(await rig().tr.onFrame(offerFrame({ xid: 0 }))).toEqual([]);
  });

  it("accepts the edge values: block length 180, 255 blocks, size at the limit", async () => {
    const r = rig();
    expect(opsOf(await r.tr.onFrame(offerFrame({ size: 25_000, blockLength: 180 })))).toEqual([0x0a]);
    const q = rig();
    expect(opsOf(await q.tr.onFrame(offerFrame({ size: 255 * 7, blockLength: 7 })))).toEqual([0x0a]);
    const v = rig();
    expect(opsOf(await v.tr.onFrame(offerFrame({ kind: Kind.voice, size: 9_000, blockLength: 180 })))).toEqual([0x0a]);
  });

  it("odd names are cleaned before they are shown", async () => {
    const s = await openIn({ name: "../a\\b\u0000\u0007" + "é".repeat(40) });
    const name = s.tr.active()[0].meta?.name ?? "";
    expect(name.startsWith(".._a_b")).toBe(true);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(40);
    expect(/[/\\\p{Cc}]/u.test(name)).toBe(false);
  });

  it("a different offer replaces the open one; the parts stay", async () => {
    const s = await openIn();
    const e = await s.tr.onFrame(offerFrame({ xid: 78 }));
    expect(states(e)).toEqual(["cancelled/0", "accepted/0"]);
    expect(s.store.objects.size).toBe(2);
    expect(s.tr.active()).toHaveLength(1);
  });
});

describe("RX_DATA", () => {
  it("blocks may come twice and in any order; the last one finishes: RX_DONE 0 and one stored object", async () => {
    const s = await openIn();
    const x = s.xid;
    expect(opsOf(await s.tr.onFrame(data(x, 2, part(2))))).toEqual([0x06]);
    expect(opsOf(await s.tr.onFrame(data(x, 0, part(0))))).toEqual([0x06]);
    expect(opsOf(await s.tr.onFrame(data(x, 0, part(0))))).toEqual([0x06]); // again: ACK again, no second put
    expect(s.store.puts).toBe(2);
    const last = await s.tr.onFrame(data(x, 1, part(1)));
    expect(opsOf(last)).toEqual([0x06, 0x07]);
    expect(sends(last)[1][5]).toBe(0);
    expect(last.filter((e) => e.type === "stored")).toHaveLength(1);
    expect(states(last)).toEqual(["done/0"]);
    expect(same(s.store.done[0].data, obj)).toBe(true);
    expect(s.tr.active()).toHaveLength(0);
    // the same object offered again: RX_HAVE and RX_DONE, but Stored only once
    const again = await s.tr.onFrame(offerFrame());
    expect(opsOf(again)).toEqual([0x0a, 0x07]);
    expect(again.filter((e) => e.type === "stored")).toHaveLength(0);
  });

  it("wrong length, wrong index, unknown number: refused without ACK", async () => {
    const s = await openIn();
    const x = s.xid;
    expect(await s.tr.onFrame(data(x, 1, part(1).slice(1)))).toEqual([]);
    expect(await s.tr.onFrame(data(x, 2, part(1)))).toEqual([]); // last block is 20 bytes
    expect(await s.tr.onFrame(data(x, 3, part(0)))).toEqual([]);
    expect(await s.tr.onFrame(data(x, 255, part(0)))).toEqual([]);
    expect(opsOf(await s.tr.onFrame(data(x + 1, 0, part(0))))).toEqual([0x01]); // unknown number: QUERY
    expect(await s.tr.onFrame(data(x, 0, new Uint8Array(0)))).toEqual([]);
    expect(s.store.puts).toBe(0);
  });

  it("digest wrong: RX_DONE 1, failed with reason 5, part removed", async () => {
    const s = await openIn();
    for (const i of [0, 1]) await s.tr.onFrame(data(s.xid, i, part(i)));
    const e = await s.tr.onFrame(data(s.xid, 2, new Uint8Array(20)));
    expect(opsOf(e)).toEqual([0x06, 0x07]);
    expect(sends(e)[1][5]).toBe(1);
    expect(states(e)).toEqual(["failed/5"]);
    expect(e.some((x) => x.type === "stored")).toBe(false);
    expect(s.store.objects.size).toBe(0);
  });

  it("unknown reason keeps its number, unknown state is ignored, DONE from the node does not end it", async () => {
    const s = await openIn();
    expect(await s.tr.onFrame(rxState(s.xid, 9))).toEqual([]);
    expect(await s.tr.onFrame(rxState(s.xid, 3))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    expect(states(await s.tr.onFrame(rxState(s.xid, 6, 77)))).toEqual(["failed/77"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("cancel sends CANCEL direction 1 and drops the parts", async () => {
    const s = await openIn();
    await s.tr.onFrame(data(s.xid, 0, part(0)));
    const e = await s.tr.cancel(1, s.xid);
    expect([cancelDir(e), states(e)]).toEqual([[1], ["cancelled/7"]]);
    expect(s.store.objects.size).toBe(0);
    expect(await s.tr.cancel(1, s.xid)).toEqual([]);
  });

  it("the user blocks the sender in the middle: CANCEL at the next frame or tick", async () => {
    const s = await openIn();
    s.blocked.add("DL1ABC");
    expect(cancelDir(await s.tr.tick())).toEqual([1]);
    expect(s.tr.active()).toHaveLength(0);
  });
});

describe("asynchronous store", () => {
  it("RX_ACK only after put() resolved; the next frame and cancel wait their turn", async () => {
    const s = await openIn();
    let release = (): void => undefined;
    s.store.gate = new Promise<void>((res) => { release = res; });
    const order: string[] = [];
    const p1 = s.tr.onFrame(data(s.xid, 0, part(0))).then((e) => { order.push(`data:${opsOf(e).join()}`); return e; });
    const p2 = s.tr.onFrame(data(s.xid, 1, part(1))).then((e) => { order.push(`data2:${opsOf(e).join()}`); });
    const p3 = s.tr.tick().then(() => { order.push("tick"); });
    const p4 = s.tr.cancel(1, s.xid).then((e) => { order.push(`cancel:${opsOf(e).join()}`); });
    await flush();
    expect(order).toEqual(["tick"]); // tick() does not wait for a store call that is still running
    expect(s.store.log).toEqual(["open 77", "put-start 0"]);
    s.store.gate = null;
    release();
    await Promise.all([p1, p2, p3, p4]);
    expect(order).toEqual(["tick", "data:6", "data2:6", "cancel:5"]);
    expect(s.store.log).toEqual(["open 77", "put-start 0", "put-done 0", "put-start 1", "put-done 1", "drop 77"]);
  });

  it("put fails: no ACK, the node repeats the block", async () => {
    const s = await openIn();
    s.store.failPuts = 1;
    expect(await s.tr.onFrame(data(s.xid, 0, part(0)))).toEqual([]);
    expect(s.tr.active()[0].done).toBe(0);
    expect(opsOf(await s.tr.onFrame(data(s.xid, 0, part(0))))).toEqual([0x06]);
    expect(s.tr.active()[0].done).toBe(1);
  });

  it("failures in a row give up with CANCEL; one success in between starts the count again", async () => {
    const s = await openIn();
    s.store.failPuts = 2;
    await s.tr.onFrame(data(s.xid, 0, part(0)));
    await s.tr.onFrame(data(s.xid, 0, part(0)));
    expect(opsOf(await s.tr.onFrame(data(s.xid, 0, part(0))))).toEqual([0x06]);
    s.store.failPuts = 3;
    expect(await s.tr.onFrame(data(s.xid, 1, part(1)))).toEqual([]);
    expect(await s.tr.onFrame(data(s.xid, 1, part(1)))).toEqual([]);
    const last = await s.tr.onFrame(data(s.xid, 1, part(1)));
    expect([cancelDir(last), states(last)]).toEqual([[1], ["failed/10"]]);
    expect(s.tr.active()).toHaveLength(0);
  });
});

