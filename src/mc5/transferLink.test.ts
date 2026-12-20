// The link to the node is down (one flag, only STATE clears it) and a transfer that survives an app restart on the node.
import { describe, expect, it } from "vitest";
import {
  CANCEL, MemXids, QUERY, TX_START, beginOut, err, need, offerFrame, opOf, openIn, opsOf, part, rig, rxData, secs, sample,
  sends, stateFrame, states, txState, xidOf,
} from "./transferFake";
import { Kind } from "./types";

const file = { dest: "DL1ABC", kind: Kind.file, format: 0, name: "a.bin", data: sample(120) };

describe("link lost, outgoing", () => {
  it("no timer runs; waiting is shown once; STATE clears the flag and the timers run again", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    s.tr.linkLost();
    expect(states(await secs(s, 1))).toEqual(["waiting/0"]);
    expect(await secs(s, 5000)).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    expect(states(await s.tr.onFrame(stateFrame({ txXid: s.xid })))).toEqual(["in_progress/0"]);
    expect(await secs(s, 119)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });

  it("a TX_NEED that was queued before the link went down does not clear the flag and starts no timer", async () => {
    const s = await beginOut();
    s.tr.linkLost();
    await secs(s, 1);
    expect(opsOf(await s.tr.onFrame(need(s.xid, 0, 1)))).toEqual([0x04]);
    expect(await secs(s, 5000)).toEqual([]);
    await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    expect(await secs(s, 119)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });

  it("a STATE that was queued before linkLost() does not clear it", async () => {
    const s = await beginOut();
    const p = s.tr.onFrame(stateFrame({ txXid: s.xid }));
    s.tr.linkLost();
    await p;
    expect(await secs(s, 5000)).not.toContainEqual(expect.objectContaining({ type: "send" }));
  });

  it("start() while the link is down waits: no TX_START, no timer, the first STATE sends it", async () => {
    const r = rig();
    r.tr.linkLost();
    const res = await r.tr.start(file);
    expect([sends(res.effects), states(res.effects)]).toEqual([[], ["waiting/0"]]);
    expect(await secs(r, 5000)).toEqual([]);
    expect(r.tr.active()[0].state).toBe("waiting");
    const e = await r.tr.onFrame(stateFrame({ txXid: 0 }));
    expect(opsOf(e)).toEqual([TX_START]);
    expect(xidOf(sends(e)[0])).toBe(res.xid);
    expect(await secs(r, 29)).toEqual([]);
    expect(opsOf(await secs(r, 1))).toEqual([QUERY]);
  });

  it("cancel() of a transfer that waited for the link still sends CANCEL", async () => {
    const r = rig();
    r.tr.linkLost();
    const res = await r.tr.start(file);
    const e = await r.tr.cancel(0, res.xid);
    expect([opsOf(e), states(e)]).toEqual([[CANCEL], ["cancelled/7"]]);
  });

  it("STATE with 0 after the link was down is an incident like any other: 5 s, then TX_START", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    s.tr.linkLost();
    await secs(s, 100);
    expect(await s.tr.onFrame(stateFrame({ txXid: 0 }))).toEqual([]);
    expect(await secs(s, 4)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([TX_START]);
  });

  it("listen mode 4 in the middle fails the outgoing transfer with reason 9", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    expect(states(await s.tr.onFrame(stateFrame({ listen: 4 })))).toEqual(["failed/9"]);
    expect(s.tr.active()).toHaveLength(0);
  });
});

describe("link lost, incoming", () => {
  it("no timeout while down; an RX_DATA that was queued does not clear the flag; STATE with the number goes on", async () => {
    const s = await openIn();
    s.tr.linkLost();
    await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect(await secs(s, 7200)).toEqual([]);
    expect(await s.tr.onFrame(stateFrame({ rxXid: s.xid }))).toEqual([]);
    expect(await secs(s, 1199)).toEqual([]);
    expect(states(await secs(s, 1))).toEqual(["failed/6"]);
  });

  it("STATE without this transfer after the link was down ends it, the parts stay; without link loss the run is kept", async () => {
    const s = await openIn();
    expect(await s.tr.onFrame(stateFrame({ rxXid: 0 }))).toEqual([]);
    expect(s.tr.active()).toHaveLength(1);
    s.tr.linkLost();
    expect(states(await s.tr.onFrame(stateFrame({ rxXid: 0 })))).toEqual(["failed/6"]);
    expect(s.tr.active()).toHaveLength(0);
    expect(s.store.objects.size).toBe(1);
  });

  it("listen mode 4 in the middle fails it with reason 9, the parts stay", async () => {
    const s = await openIn();
    await s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect(states(await s.tr.onFrame(stateFrame({ listen: 4 })))).toEqual(["failed/9"]);
    expect(s.tr.active()).toHaveLength(0);
    expect(s.store.objects.size).toBe(1);
  });
});

describe("a transfer the node still holds after an app restart", () => {
  const xidsWith = (xid: number, agoMs: number): MemXids => {
    const x = new MemXids();
    x.rows.push({ xid, at: 1_000_000 - agoMs });
    return x;
  };

  it("our own number of the last 10 minutes: CANCEL direction 0, once per number", async () => {
    const r = rig({ xids: xidsWith(4242, 100_000) });
    const e = await r.tr.onFrame(stateFrame({ txXid: 4242 }));
    expect([opsOf(e), xidOf(sends(e)[0]), sends(e)[0][5]]).toEqual([[CANCEL], 4242, 0]);
    expect(await r.tr.onFrame(stateFrame({ txXid: 4242 }))).toEqual([]);
  });

  it("a number that is not ours belongs to another app: left alone, also when it is older than 10 minutes", async () => {
    const r = rig({ xids: xidsWith(4242, 100_000) });
    expect(await r.tr.onFrame(stateFrame({ txXid: 9999 }))).toEqual([]);
    const old = rig({ xids: xidsWith(4242, 601_000) });
    expect(await old.tr.onFrame(stateFrame({ txXid: 4242 }))).toEqual([]);
    expect(await rig().tr.onFrame(stateFrame({ txXid: 0 }))).toEqual([]);
  });

  it("listen mode 4: nothing is cancelled", async () => {
    const r = rig({ xids: xidsWith(4242, 1000) });
    expect(await r.tr.onFrame(stateFrame({ txXid: 4242, listen: 4 }))).toEqual([]);
  });

  it("start() ends in waiting through ERROR 2 while another app's transfer runs, and goes on when it ends", async () => {
    const r = rig({ xids: xidsWith(4242, 100_000) });
    const res = await r.tr.start(file);
    expect(opsOf(res.effects)).toEqual([TX_START]);
    expect(states(await r.tr.onFrame(err(TX_START, res.xid, 2)))).toEqual(["waiting/2"]);
    expect(await r.tr.onFrame(stateFrame({ txXid: 9999 }))).toEqual([]);
    expect(opsOf(await r.tr.onFrame(stateFrame({ txXid: 0 })))).toEqual([TX_START]);
    expect(r.tr.active()[0]).toMatchObject({ state: "waiting", reason: 2 });
  });

  it("the old transfer is cancelled while our new one waits, then the new one starts", async () => {
    const r = rig({ xids: xidsWith(4242, 100_000) });
    const res = await r.tr.start(file);
    await r.tr.onFrame(err(TX_START, res.xid, 2));
    const e = await r.tr.onFrame(stateFrame({ txXid: 4242 }));
    expect([opsOf(e), xidOf(sends(e)[0]), sends(e)[0][5]]).toEqual([[CANCEL], 4242, 0]);
    expect(opsOf(await r.tr.onFrame(stateFrame({ txXid: 0 })))).toEqual([TX_START]);
  });

  it("our running number and one that ended here are no stale transfers", async () => {
    const s = await beginOut();
    expect(await s.tr.onFrame(stateFrame({ txXid: s.xid }))).toEqual([]);
    await s.tr.onFrame(need(s.xid, 0, 1));
    await s.tr.onFrame(txState(s.xid, 3, 0, 3));
    expect(await s.tr.onFrame(stateFrame({ txXid: s.xid }))).toEqual([]); // STATE that was in front of TX_STATE
    const c = await beginOut();
    await c.tr.cancel(0, c.xid);
    expect(await c.tr.onFrame(stateFrame({ txXid: c.xid }))).toEqual([]);
  });

  it("an offer is not mixed up with the numbers: the incoming object is not touched", async () => {
    const r = rig({ xids: xidsWith(77, 1000) });
    await r.tr.onFrame(offerFrame());
    expect(await r.tr.onFrame(stateFrame({ rxXid: 77 }))).toEqual([]);
    expect(opOf(sends(await r.tr.onFrame(rxData(77, 0, part(0))))[0])).toBe(0x06);
  });
});
