// Incoming transfer: finished objects, refused offers, unknown numbers, changed objects, ERROR 11, odd storage.
import { describe, expect, it } from "vitest";
import { Kind } from "./types";
import {
  CANCEL, QUERY, cancelDir, err, obj, offerFrame, openIn, opsOf, part, rig, rxData, rxState, same, sample, secs, sends, sha256,
  states,
} from "./transferFake";

const RX_ACK = 0x06;
const RX_DONE = 0x07;
const RX_HAVE = 0x0a;

async function finished() {
  const s = await openIn();
  for (const i of [0, 1, 2]) await s.tr.onFrame(rxData(s.xid, i, part(i)));
  return s;
}
const done = (frames: Uint8Array[]): number => frames.filter((f) => f[2] === RX_DONE).length;

describe("a finished object is remembered until RX_STATE with a final state", () => {
  it("RX_DATA of it gets RX_ACK and RX_DONE; nothing is stored again", async () => {
    const s = await finished();
    expect(s.tr.active()).toHaveLength(0);
    const e = await s.tr.onFrame(rxData(s.xid, 1, part(1)));
    expect(opsOf(e)).toEqual([RX_ACK, RX_DONE]);
    expect([sends(e)[0][5], sends(e)[1][5]]).toEqual([1, 0]);
    expect(s.store.puts).toBe(3);
    expect(e.some((x) => x.type === "stored")).toBe(false);
    expect(await s.tr.onFrame(rxData(s.xid, 1, part(2)))).toEqual([]); // not a block of this object
  });

  it("RX_DONE is repeated every 5 s, for 10 minutes at most", async () => {
    const s = await finished();
    expect(await secs(s, 4)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([RX_DONE]);
    expect(await secs(s, 4)).toEqual([]);
    expect(done(sends(await secs(s, 1)))).toBe(1);
    const rest = sends(await secs(s, 700));
    expect(done(rest)).toBe(117);
    expect(await secs(s, 100)).toEqual([]);
  });

  it.each([3, 4, 5, 6])("RX_STATE %i ends it: no more RX_DONE, a block of it is an unknown number again", async (state) => {
    const s = await finished();
    expect(await s.tr.onFrame(rxState(s.xid, state))).toEqual([]);
    expect(await secs(s, 30)).toEqual([]);
    expect(opsOf(await s.tr.onFrame(rxData(s.xid, 0, part(0))))).toEqual([QUERY]);
  });

  it("RX_STATE accepted or in progress does not end it", async () => {
    const s = await finished();
    await s.tr.onFrame(rxState(s.xid, 1));
    await s.tr.onFrame(rxState(s.xid, 2));
    expect(opsOf(await secs(s, 5))).toEqual([RX_DONE]);
  });

  it("is reported as stored exactly once, also when the offer or the blocks come again", async () => {
    const s = await openIn();
    const all: TransferEffects = [];
    for (const i of [0, 1, 2]) all.push(...(await s.tr.onFrame(rxData(s.xid, i, part(i)))));
    all.push(...(await s.tr.onFrame(rxData(s.xid, 0, part(0)))));
    all.push(...(await s.tr.onFrame(offerFrame())));
    all.push(...(await s.tr.onFrame(rxData(s.xid, 2, part(2)))));
    expect(all.filter((x) => x.type === "stored")).toHaveLength(1);
    expect(s.store.done).toHaveLength(1);
    expect(same(s.store.done[0].data, obj)).toBe(true);
  });

  it("the same offer again gets RX_HAVE with all blocks and RX_DONE", async () => {
    const s = await finished();
    const e = await s.tr.onFrame(offerFrame());
    expect(opsOf(e)).toEqual([RX_HAVE, RX_DONE]);
    expect(sends(e)[0].slice(5)[0]).toBe(0xe0);
  });

  it("a wrong digest is remembered too: RX_DONE 1 again", async () => {
    const s = await openIn();
    for (const i of [0, 1]) await s.tr.onFrame(rxData(s.xid, i, part(i)));
    await s.tr.onFrame(rxData(s.xid, 2, new Uint8Array(20)));
    const e = await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect([opsOf(e), sends(e)[1][5]]).toEqual([[RX_ACK, RX_DONE], 1]);
    expect(done(sends(await secs(s, 5)))).toBe(1);
  });

  it("ERROR 11 for RX_DONE of a finished object: forgotten after 5 s", async () => {
    const s = await finished();
    expect(await s.tr.onFrame(err(RX_DONE, s.xid, 11))).toEqual([]);
    await secs(s, 3);
    expect(opsOf(await secs(s, 2))).toEqual([]);
    expect(opsOf(await s.tr.onFrame(rxData(s.xid, 0, part(0))))).toEqual([QUERY]);
  });
});
type TransferEffects = Awaited<ReturnType<ReturnType<typeof rig>["tr"]["onFrame"]>>;

describe("cancelled and refused offers are remembered for 10 minutes", () => {
  it("cancelled by the user: the same offer gets CANCEL and the store is not touched", async () => {
    const s = await openIn();
    await s.tr.cancel(1, s.xid);
    s.store.log.length = 0;
    const e = await s.tr.onFrame(offerFrame());
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[CANCEL], [1], []]);
    expect(s.store.log).toEqual([]);
  });

  it("a new object from the same sender is not affected: other number, or same number and other digest", async () => {
    const s = await openIn();
    await s.tr.cancel(1, s.xid);
    expect(opsOf(await s.tr.onFrame(offerFrame({ xid: 78 })))).toEqual([RX_HAVE]);
    expect(opsOf(await s.tr.onFrame(offerFrame({ digest: sha256(sample(120, 5)).slice(0, 8) })))).toEqual([RX_HAVE]);
    expect(opsOf(await s.tr.onFrame(offerFrame({ sender: "DL2XYZ" })))).toEqual([RX_HAVE]); // other sender, same number
  });

  it("10 minutes later it is asked again", async () => {
    const s = await openIn();
    await s.tr.cancel(1, s.xid);
    await secs(s, 599);
    expect(opsOf(await s.tr.onFrame(offerFrame()))).toEqual([CANCEL]);
    await secs(s, 1);
    expect(opsOf(await s.tr.onFrame(offerFrame()))).toEqual([RX_HAVE]);
  });

  it("refused: storage full, blocked sender, nonsense offer", async () => {
    const full = rig();
    full.store.refuse = true;
    await full.tr.onFrame(offerFrame());
    full.store.refuse = false;
    expect(opsOf(await full.tr.onFrame(offerFrame()))).toEqual([CANCEL]);
    const blocked = rig({ blocked: new Set(["DL1ABC"]) });
    await blocked.tr.onFrame(offerFrame());
    blocked.blocked.clear();
    expect(opsOf(await blocked.tr.onFrame(offerFrame()))).toEqual([CANCEL]);
    const big = rig();
    await big.tr.onFrame(offerFrame({ size: 25_001 }));
    expect(opsOf(await big.tr.onFrame(offerFrame({ size: 25_001 })))).toEqual([CANCEL]);
  });

  it("blocked in the middle: the object is remembered as refused", async () => {
    const s = await openIn();
    s.blocked.add("DL1ABC");
    await s.tr.tick();
    s.blocked.clear();
    expect(opsOf(await s.tr.onFrame(offerFrame()))).toEqual([CANCEL]);
  });

  it("memory is bounded: after many refusals the first one is forgotten before the 10 minutes are over", async () => {
    const r = rig({ blocked: new Set(["DL1ABC"]) });
    for (let i = 1; i <= 1000; i += 1) await r.tr.onFrame(offerFrame({ xid: i }));
    r.blocked.clear();
    expect(opsOf(await r.tr.onFrame(offerFrame({ xid: 1000 })))).toEqual([CANCEL]);
    expect(opsOf(await r.tr.onFrame(offerFrame({ xid: 1 })))).toEqual([RX_HAVE]);
  });
});

describe("RX_DATA for an unknown number and silence", () => {
  it("QUERY brings the offer back; at most one per 30 s", async () => {
    const r = rig();
    expect(opsOf(await r.tr.onFrame(rxData(55, 0, part(0))))).toEqual([QUERY]);
    expect(await r.tr.onFrame(rxData(55, 1, part(1)))).toEqual([]);
    await secs(r, 29);
    expect(await r.tr.onFrame(rxData(55, 1, part(1)))).toEqual([]);
    await secs(r, 1);
    expect(opsOf(await r.tr.onFrame(rxData(55, 1, part(1))))).toEqual([QUERY]);
  });

  it("also for another number while a transfer is open; the open one is not touched", async () => {
    const s = await openIn();
    expect(opsOf(await s.tr.onFrame(rxData(s.xid + 1, 0, part(0))))).toEqual([QUERY]);
    expect(s.tr.active()[0].xid).toBe(s.xid);
  });

  it("a silent incoming transfer ends after 20 minutes, the parts stay", async () => {
    const s = await openIn();
    await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect(await secs(s, 1199)).toEqual([]);
    expect(states(await secs(s, 1))).toEqual(["failed/6"]);
    expect(s.store.objects.size).toBe(1);
  });

  it("the clock going back counts the silence again from there", async () => {
    const s = await openIn();
    s.clock.t -= 3_600_000;
    expect(await s.tr.tick()).toEqual([]);
    expect(await secs(s, 1199)).toEqual([]);
    expect(states(await secs(s, 1))).toEqual(["failed/6"]);
  });
});

describe("the same sender, number and digest, but another object", () => {
  it.each([
    ["size", { size: 130 }],
    ["kind", { kind: Kind.image }],
    ["block length", { blockLength: 60 }],
  ])("another %s: the old parts are dropped, then the object is opened", async (_n, over) => {
    const s = await openIn();
    await s.tr.onFrame(rxData(s.xid, 1, part(1)));
    s.store.log.length = 0;
    const e = await s.tr.onFrame(offerFrame(over));
    expect(s.store.log).toEqual(["drop 77", "open 77"]);
    expect(sends(e)[0].slice(5).every((b) => b === 0)).toBe(true);
    expect(states(e)).toEqual(["cancelled/0", "accepted/0"]);
    expect(s.tr.active()[0].done).toBe(0);
  });

  it("the same object again is not dropped: the parts are kept", async () => {
    const s = await openIn();
    await s.tr.onFrame(rxData(s.xid, 1, part(1)));
    s.store.log.length = 0;
    const e = await s.tr.onFrame(offerFrame());
    expect(s.store.log).toEqual([]); // not even opened again
    expect(sends(e)[0].slice(5)[0]).toBe(0x40);
  });

  it("also when the first object is finished: the new one is reported as stored again", async () => {
    const s = await finished();
    const e = await s.tr.onFrame(offerFrame({ size: 130 }));
    expect(s.store.log.slice(-2)).toEqual(["drop 77", "open 77"]);
    expect(opsOf(e)).toEqual([RX_HAVE]);
  });
});

describe("ERROR 11 for the incoming transfer", () => {
  it.each([RX_ACK, RX_DONE, RX_HAVE])("op %i: waits 5 s for RX_STATE, then fails with 11", async (op) => {
    const s = await openIn();
    expect(await s.tr.onFrame(err(op, s.xid, 11))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    expect(await secs(s, 4)).toEqual([]);
    expect(states(await secs(s, 1))).toEqual(["failed/11"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("RX_STATE with the real reason within the 5 s ends it with that reason", async () => {
    const s = await openIn();
    await s.tr.onFrame(err(RX_ACK, s.xid, 11));
    expect(states(await s.tr.onFrame(rxState(s.xid, 5, 7)))).toEqual(["cancelled/7"]);
    expect(await secs(s, 10)).toEqual([]);
  });

  it("RX_STATE in progress means the node still has it", async () => {
    const s = await openIn();
    await s.tr.onFrame(err(RX_ACK, s.xid, 11));
    await s.tr.onFrame(rxState(s.xid, 2));
    expect(await secs(s, 10)).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
  });

  it("every other reason ends it at once; other numbers and other operations are ignored", async () => {
    const s = await openIn();
    expect(await s.tr.onFrame(err(RX_ACK, s.xid + 1, 9))).toEqual([]);
    expect(await s.tr.onFrame(err(0x04, s.xid, 9))).toEqual([]);
    expect(await s.tr.onFrame(err(0x03, s.xid, 9))).toEqual([]);
    expect(states(await s.tr.onFrame(err(RX_DONE, s.xid, 9)))).toEqual(["failed/9"]);
    expect(s.tr.active()).toHaveLength(0);
  });
});

describe("a storage and a node that do odd things", () => {
  it("finish() throws: CANCEL and failed/10, the parts stay for a new offer", async () => {
    const s = await openIn();
    s.store.finishThrows = true;
    for (const i of [0, 1]) await s.tr.onFrame(rxData(s.xid, i, part(i)));
    const e = await s.tr.onFrame(rxData(s.xid, 2, part(2)));
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[RX_ACK, CANCEL], [1], ["failed/10"]]);
    expect(s.store.objects.size).toBe(1);
    expect(e.some((x) => x.type === "stored")).toBe(false);
  });

  it("open() throws: CANCEL, nothing shown", async () => {
    const r = rig();
    r.store.openThrows = true;
    const e = await r.tr.onFrame(offerFrame());
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[CANCEL], [1], []]);
    expect(r.tr.active()).toHaveLength(0);
  });

  it.each([31, 33, 0])("a map of %i bytes is refused with CANCEL", async (n) => {
    const r = rig();
    r.store.mapOverride = new Uint8Array(n);
    const e = await r.tr.onFrame(offerFrame());
    expect([opsOf(e), states(e)]).toEqual([[CANCEL], []]);
    expect(r.tr.active()).toHaveLength(0);
  });

  it("bits beyond the object are cleared in the map and do not count; bits inside do", async () => {
    const r = rig();
    const map = new Uint8Array(32);
    map[0] = 0x80; // block 0
    map[0] |= 0x08; // block 4: the object has 3
    map[31] = 0xff; // blocks 248 to 255
    r.store.mapOverride = map;
    const e = await r.tr.onFrame(offerFrame());
    expect(sends(e)[0].slice(5)).toEqual(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0x80 : 0)));
    expect(r.tr.active()[0].done).toBe(1);
  });

  it("the map from the store is copied: changing it later changes nothing", async () => {
    const r = rig();
    const map = new Uint8Array(32);
    r.store.mapOverride = map;
    await r.tr.onFrame(offerFrame());
    map[0] = 0xff;
    expect(opsOf(await r.tr.onFrame(rxData(77, 0, part(0))))).toEqual([RX_ACK]);
    expect(r.store.puts).toBe(1);
  });

  it("the block of the frame is copied: changing the frame later changes nothing in the store", async () => {
    const s = await openIn();
    const block = part(0).slice();
    await s.tr.onFrame(rxData(s.xid, 0, block));
    block.fill(0xee);
    const stored = Array.from(s.store.objects.values())[0].blocks.get(0);
    expect(same(stored, part(0))).toBe(true);
  });

  it("an offer that differs only in the sender or only in the digest replaces the open one", async () => {
    const s = await openIn();
    expect(states(await s.tr.onFrame(offerFrame({ sender: "DL2XYZ" })))).toEqual(["cancelled/0", "accepted/0"]);
    const other = sha256(sample(120, 5)).slice(0, 8);
    expect(states(await s.tr.onFrame(offerFrame({ sender: "DL2XYZ", digest: other })))).toEqual(["cancelled/0", "accepted/0"]);
    expect(states(await s.tr.onFrame(offerFrame({ sender: "DL2XYZ", digest: other })))).toEqual([]); // same again
    expect(s.tr.active()).toHaveLength(1);
  });

  it("a sender blocked in the middle is noticed at the next frame, not only at tick(); the block is not acknowledged", async () => {
    const s = await openIn();
    s.blocked.add("DL1ABC");
    const e = await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[CANCEL], [1], ["cancelled/7"]]);
    expect(s.store.puts).toBe(0);
  });

  it("the blocked check uses the cleaned sender name", async () => {
    const r = rig({ blocked: new Set(["DL1ABC"]) });
    const e = await r.tr.onFrame(offerFrame({ sender: " DL1ABC\u0001" }));
    expect([opsOf(e), r.store.log]).toEqual([[CANCEL], []]);
  });

  it("an offer that arrives while the node is silent for its own number 0 is ignored", async () => {
    const r = rig();
    expect(await r.tr.onFrame(offerFrame({ xid: 0 }))).toEqual([]);
  });
});
