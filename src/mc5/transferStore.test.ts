// A store or XidStore that never answers must not block anything; slow storage must not delay the other direction.
import { describe, expect, it } from "vitest";
import { Kind } from "./types";
import {
  CANCEL, MemXids, cancelDir, flush, gate, need, never, offerFrame, openIn, opsOf, part, rig, rxData, sample, secs, settle, stateFrame,
  states,
} from "./transferFake";

const file = { dest: "DL1ABC", kind: Kind.file, format: 0, name: "a.bin", data: sample(120) };

describe("xids that never answers", () => {
  it.each([
    ["recent()", "gateRecent"],
    ["add()", "gateAdd"],
  ] as const)("%s: start() fails with reason storage 10 s after the call, the next start() works", async (_n, which) => {
    const xids = new MemXids();
    xids[which] = never();
    const r = rig({ xids });
    const p = r.tr.start(file);
    expect(await settle(p)).toBe("pending");
    await secs(r, 9);
    expect(await settle(p)).toBe("pending");
    await secs(r, 1);
    expect(await settle(p)).toBe("storage");
    expect(r.tr.active()).toHaveLength(0);
    xids[which] = null;
    const again = r.tr.start(file);
    expect(await settle(again)).toBe("ok");
    expect(r.tr.active()).toHaveLength(1);
  });

  it("a result that comes late does no harm", async () => {
    const xids = new MemXids();
    const g = gate();
    xids.gateAdd = g.promise;
    const r = rig({ xids });
    const p = r.tr.start(file);
    await flush();
    await secs(r, 10);
    expect(await settle(p)).toBe("storage");
    xids.gateAdd = null;
    g.open();
    await flush();
    expect(r.tr.active()).toHaveLength(0);
    expect(await settle(r.tr.start(file))).toBe("ok");
    expect(r.tr.active()).toHaveLength(1);
  });

  it("add() is awaited: TX_START goes out only after the number is stored", async () => {
    const xids = new MemXids();
    const g = gate();
    xids.gateAdd = g.promise;
    const r = rig({ xids });
    const p = r.tr.start(file);
    expect(await settle(p)).toBe("pending");
    expect(xids.rows).toHaveLength(0);
    xids.gateAdd = null;
    g.open();
    const res = await p;
    expect(opsOf(res.effects)).toEqual([0x03]);
    expect(xids.rows).toEqual([{ xid: res.xid, at: r.clock.t }]);
  });
});

describe("store that never answers", () => {
  it("open(): the offer is refused with CANCEL after 10 s; a late map does no harm", async () => {
    const r = rig();
    const g = gate();
    r.store.openGate = g.promise;
    const p = r.tr.onFrame(offerFrame());
    expect(await settle(p)).toBe("pending");
    await secs(r, 10);
    const e = await p;
    expect([opsOf(e), cancelDir(e), states(e)]).toEqual([[CANCEL], [1], []]);
    r.store.openGate = null;
    g.open();
    await flush();
    expect(r.tr.active()).toHaveLength(0);
    expect(opsOf(await r.tr.onFrame(offerFrame({ xid: 78 })))).toEqual([0x0a]); // the next object is fine
  });

  it("put(): counted as a failure, no ACK, the block can come again; a late put does no harm", async () => {
    const s = await openIn();
    const g = gate();
    s.store.gate = g.promise;
    const p = s.tr.onFrame(rxData(s.xid, 0, part(0)));
    expect(await settle(p)).toBe("pending");
    await secs(s, 10);
    expect(await p).toEqual([]);
    s.store.gate = null;
    g.open();
    await flush();
    expect(s.tr.active()[0].done).toBe(0);
    expect(opsOf(await s.tr.onFrame(rxData(s.xid, 0, part(0))))).toEqual([0x06]);
    expect(s.tr.active()[0].done).toBe(1);
  });

  it("finish(): CANCEL and failed/10 after 10 s, the parts stay", async () => {
    const s = await openIn();
    for (const i of [0, 1]) await s.tr.onFrame(rxData(s.xid, i, part(i)));
    s.store.finishGate = never();
    const p = s.tr.onFrame(rxData(s.xid, 2, part(2)));
    expect(await settle(p)).toBe("pending");
    await secs(s, 10);
    const e = await p;
    expect([opsOf(e), states(e)]).toEqual([[0x06, CANCEL], ["failed/10"]]);
    expect(s.store.objects.size).toBe(1);
  });

  it("drop() inside cancel(): the answer comes after 10 s", async () => {
    const s = await openIn();
    s.store.dropGate = never();
    const p = s.tr.cancel(1, s.xid);
    expect(await settle(p)).toBe("pending");
    await secs(s, 10);
    const e = await p;
    expect([cancelDir(e), states(e)]).toEqual([[1], ["cancelled/7"]]);
  });

  it("tick() does not wait for a store call that is still running", async () => {
    const s = await openIn();
    s.store.gate = never();
    void s.tr.onFrame(rxData(s.xid, 0, part(0)));
    await flush();
    expect(await settle(s.tr.tick())).toBe("ok");
  });
});

describe("separate queues for outgoing and incoming", () => {
  it("a put that hangs does not delay TX_NEED, TX_DATA or cancel of the outgoing transfer", async () => {
    const r = rig();
    await r.tr.onFrame(stateFrame({ blockLength: 50 }));
    const out = await r.tr.start(file);
    await r.tr.onFrame(offerFrame());
    r.store.gate = never();
    void r.tr.onFrame(rxData(77, 0, part(0)));
    await flush();
    const pn = r.tr.onFrame(need(out.xid, 0, 3));
    expect(await settle(pn)).toBe("ok");
    expect(opsOf(await pn)).toEqual([0x04, 0x04, 0x04]);
    expect(await settle(r.tr.cancel(0, out.xid))).toBe("ok");
  });

  it("an xids call that hangs does not delay RX_DATA", async () => {
    const xids = new MemXids();
    const r = rig({ xids });
    await r.tr.onFrame(offerFrame());
    xids.gateRecent = never();
    void r.tr.start(file);
    await flush();
    const pd = r.tr.onFrame(rxData(77, 0, part(0)));
    expect(await settle(pd)).toBe("ok");
    expect(opsOf(await pd)).toEqual([0x06]);
  });

  it("a hanging outgoing start() does not delay the offer", async () => {
    const xids = new MemXids();
    xids.gateAdd = never();
    const r = rig({ xids });
    void r.tr.start(file);
    await flush();
    const po = r.tr.onFrame(offerFrame());
    expect(await settle(po)).toBe("ok");
    expect(opsOf(await po)).toEqual([0x0a]);
  });
});
