// What a phone does to a transfer: the app sleeps, the link goes twice, a CANCEL gets lost, the storage is slow.
import { describe, expect, it } from "vitest";
import {
  CANCEL, QUERY, TX_START, beginOut, err, gate, need, obj, offerFrame, openIn, opsOf, part, rig, rxData, rxState, secs, sends,
  settle, stateFrame, states, txState, xidOf,
} from "./transferFake";
import { World } from "./transferNode";
import { same, sample } from "./transferFake";
import { Kind } from "./types";
import type { TransferEffect } from "./types";

const data = sample(2000);
async function startIn(w: World): Promise<number> {
  await w.apply(await w.r.tr.onFrame(stateFrame({ blockLength: 50 })));
  const res = await w.r.tr.start({ dest: "DL1ABC", kind: Kind.image, format: 1, name: "p.jpg", data });
  await w.apply(res.effects);
  return res.xid;
}
async function delivered(w: World): Promise<void> {
  await w.run(() => w.r.tr.active().length === 0, 6000);
  expect(w.shown.at(-1)).toBe("0:done/0");
  expect(same(w.node.got, data)).toBe(true);
}

describe("the 10 minutes of a used number count from the start the node accepted", () => {
  it("another transfer ran first, then the link is lost and the node forgets ours", async () => {
    const w = new World();
    w.node.busySteps = 300;
    await startIn(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 3);
    w.node.tx = null; // the node gave up while the app was away (8 asks)
    await w.drop(40);
    await delivered(w);
  });

  it("the node forgets it twice, the second time after the restart was accepted", async () => {
    const w = new World();
    await startIn(w);
    for (let i = 0; i < 2; i += 1) {
      await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 3, 6000);
      w.node.tx = null;
      await w.drop(40);
    }
    await delivered(w);
  });

  it("the first TX_START reached the node a little later than it was sent", async () => {
    const w = new World();
    const xid = await startIn(w);
    await w.run(() => w.node.used.has(xid));
    w.node.used.set(xid, (w.node.used.get(xid) ?? 0) + 2);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 3);
    w.node.tx = null;
    await w.drop(40);
    await delivered(w);
  });
});

describe("a CANCEL that got lost", () => {
  it("is sent again when the node still names the number after the link was down", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    s.tr.linkLost();
    await s.tr.cancel(0, s.xid);
    const e = await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    expect([opsOf(e), xidOf(sends(e)[0])]).toEqual([[CANCEL], s.xid]);
    expect(await s.tr.onFrame(stateFrame({ txXid: s.xid }))).toEqual([]); // a STATE that crossed it
    await secs(s, 5);
    expect(opsOf(await s.tr.onFrame(stateFrame({ txXid: s.xid })))).toEqual([CANCEL]);
  });

  it("also the CANCEL of a transfer the app gave up", async () => {
    const s = await beginOut();
    expect(states(await secs(s, 600))).toEqual(["failed/6"]);
    await secs(s, 60);
    expect(opsOf(await s.tr.onFrame(stateFrame({ txXid: s.xid })))).toEqual([CANCEL]);
  });

  it("a transfer the node ended itself gets none", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    await s.tr.onFrame(txState(s.xid, 3, 0, 3));
    await secs(s, 60);
    expect(await s.tr.onFrame(stateFrame({ txXid: s.xid }))).toEqual([]);
  });
});

describe("the app slept", () => {
  it("11 minutes without a tick end no outgoing transfer; the result that waited is taken", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    s.clock.t += 660_000;
    const e = await s.tr.tick();
    expect(states(e)).toEqual([]);
    expect(states(await s.tr.onFrame(txState(s.xid, 3, 0, 3)))).toEqual(["done/0"]);
  });

  it("nor one that waits for another transfer, nor an incoming one", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    s.clock.t += 660_000;
    expect(states(await s.tr.tick())).toEqual([]);
    const i = await openIn();
    i.clock.t += 3_600_000;
    expect(states(await i.tr.tick())).toEqual([]);
  });

  it("a storage call that was cut in two by the sleep is not a failure", async () => {
    const s = await openIn();
    for (const n of [0, 1]) await s.tr.onFrame(rxData(s.xid, n, part(n)));
    const g = gate();
    s.store.finishGate = g.promise;
    const p = s.tr.onFrame(rxData(s.xid, 2, part(2)));
    await settle(Promise.resolve());
    s.clock.t += 60_000;
    void s.tr.tick();
    g.open();
    expect(states(await p)).toEqual(["done/0"]);
  });

  it("slow ticks (background) still count, 5 s each", async () => {
    const s = await beginOut();
    const ops: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      s.clock.t += 60_000;
      ops.push(...opsOf(await s.tr.tick()));
    }
    expect(ops).toEqual([QUERY]);
  });
});

describe("one direction does not hold back the other", () => {
  it("frameParts and tickParts hand out the outgoing effects while the storage of an incoming block hangs", async () => {
    const r = rig();
    await r.tr.onFrame(stateFrame({ blockLength: 50 }));
    const out = await r.tr.start({ dest: "DL1ABC", kind: Kind.file, format: 0, name: "a.bin", data: obj });
    await r.tr.onFrame(err(TX_START, out.xid, 2));
    await r.tr.onFrame(offerFrame());
    const g = gate();
    r.store.gate = g.promise;
    void r.tr.onFrame(rxData(77, 0, part(0)));
    const got: TransferEffect[] = [];
    for (const p of r.tr.frameParts(stateFrame({ txXid: 0, rxXid: 77 }))) void p.then((e) => got.push(...e));
    await settle(Promise.resolve());
    got.push(...(await r.tr.cancel(0, out.xid)));
    expect(opsOf(got)).toEqual([TX_START, CANCEL]); // in this order: never a start after its cancel
    r.store.gate = null;
    g.open();
  });

  it("a tick does not wait for a start that hangs in the number store", async () => {
    const r = rig();
    r.xids.gateRecent = new Promise<void>(() => undefined);
    void r.tr.start({ dest: "DL1ABC", kind: Kind.file, format: 0, name: "a.bin", data: obj });
    await settle(Promise.resolve());
    expect(await settle(r.tr.tick())).toBe("ok");
  });
});

describe("incoming, offered again", () => {
  it("while it runs: answered from memory, also when the storage would refuse now, and the state stays", async () => {
    const s = await openIn();
    await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    s.store.refuse = true;
    const e = await s.tr.onFrame(offerFrame());
    expect(opsOf(e)).toEqual([0x0a]);
    expect(sends(e)[0][5]).toBe(0x80);
    expect(s.tr.active()[0]).toMatchObject({ state: "in_progress", done: 1 });
  });

  it("after RX_STATE ended it: reported as stored once", async () => {
    const s = await openIn();
    const all: TransferEffect[] = [];
    for (const n of [0, 1, 2]) all.push(...(await s.tr.onFrame(rxData(s.xid, n, part(n)))));
    await s.tr.onFrame(rxState(s.xid, 3));
    all.push(...(await s.tr.onFrame(offerFrame())));
    expect(all.filter((e) => e.type === "stored")).toHaveLength(1);
    expect(opsOf(all).at(-1)).toBe(0x07);
  });
});

describe("after ERROR 10", () => {
  it("STATE 0 starts nothing while the 10 minutes run", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 3));
    await secs(s, 40);
    await s.tr.onFrame(err(0x04, s.xid, 11));
    await secs(s, 5);
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    await secs(s, 60);
    await s.tr.onFrame(stateFrame({ txXid: 0 }));
    expect(opsOf(await secs(s, 60))).toEqual([]);
  });

  it("counts from the TX_START that ended the wait for another transfer, also when the node never showed ours", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    await secs(s, 300);
    expect(opsOf(await s.tr.onFrame(stateFrame({ txXid: 0 })))).toEqual([TX_START]);
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    expect(opsOf(await secs(s, 614))).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([TX_START]);
  });

  it("a new TX_START asks after 30 s again, not after 120 s", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 3));
    await secs(s, 40);
    await s.tr.onFrame(err(0x04, s.xid, 11));
    expect(opsOf(await secs(s, 5))).toEqual([TX_START]);
    expect(opsOf(await secs(s, 30))).toEqual([QUERY]);
  });
});
