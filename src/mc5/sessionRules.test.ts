// Rules of the session that one line of code keeps: what the queue drops, what an old link may not do, what a state that
// comes during addSent() does, what the database is asked to write.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCancel, buildRxAck } from "./link";
import { RETRIES_MAX, RETRY_MS, SentObjects } from "./sessionObjects";
import { adv, flush, kit, nodeBytes, objParams, opOf, up, Wired } from "./sessionKit";
import type { Kit } from "./sessionKit";
import { Transfers } from "./transfer";
import { gate } from "./transferFake";
import type { TransferEffect, TransferProgress } from "./types";
import { Kind } from "./types";

const TX_START = 0x03;
const TX_DATA = 0x04;
const RX_ACK = 0x06;
const OTHER = Uint8Array.from([5, 0x4d, 8, 0, 0]);
const outStates = (k: Kit): string[] => k.progress.filter((x) => x.p.direction === 0).map((x) => x.p.state);
const recsOf = (k: Kit): number => (k.s as unknown as { objects: { recs: Map<number, unknown> } }).objects.recs.size;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the queue", () => {
  it("is emptied when the link goes down: what waited does not go out when it comes back", async () => {
    const k = kit();
    await up(k);
    const hold = gate();
    k.net.delay = hold.promise;
    for (let i = 0; i < 3; i += 1) k.s.sendFrame(Uint8Array.from([5, 0x4d, 8, i, 0])); // one in flight, two wait
    k.s.connected(false);
    k.s.connected(true);
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    expect(k.sent.filter((f) => opOf(f) === 8)).toHaveLength(1);
  });

  it("TX_DATA that waits is dropped when the transfer is cancelled (CANCEL from outside)", async () => {
    const k = kit();
    await up(k);
    const { xid } = await k.s.startObject(objParams());
    await flush();
    const hold = gate();
    k.net.delay = hold.promise;
    k.s.sendFrame(OTHER); // in flight
    k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: 0, count: 3 }));
    await flush();
    const from = k.sent.length;
    expect(k.s.sendFrame(buildCancel(xid, 0))).toBe(true);
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    expect(k.sent.slice(from).filter((f) => opOf(f) === TX_DATA)).toHaveLength(0);
    expect(outStates(k)).not.toContain("cancelled"); // no progress dropped them: the frame did
  });

  it("TX_DATA that waits is dropped when the transfer reaches a final state", async () => {
    const k = kit();
    await up(k);
    const { xid } = await k.s.startObject(objParams());
    await flush();
    const hold = gate();
    k.net.delay = hold.promise;
    k.s.sendFrame(OTHER);
    k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: 0, count: 3 }));
    await flush();
    const from = k.sent.length;
    k.s.onFrame(nodeBytes({ op: "txState", xid, state: 3, reason: 0, done: 40, total: 40 }));
    await flush();
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    expect(k.sent.slice(from).filter((f) => opOf(f) === TX_DATA)).toHaveLength(0);
  });
});

describe("effects of the transfer logic", () => {
  it("a frame that was made for an older link is not sent (epoch)", async () => {
    const k = kit();
    await up(k);
    let late: (e: TransferEffect[]) => void = () => undefined;
    vi.spyOn(Transfers.prototype, "frameParts").mockImplementationOnce(() => [new Promise<TransferEffect[]>((res) => { late = res; })]);
    k.s.onFrame(nodeBytes({ op: "txNeed", xid: 5, index: 0, count: 1 }));
    k.s.connected(false);
    k.s.connected(true);
    await flush();
    k.s.onFrame(nodeBytes({ op: "state", apiVersion: 1, listen: 5, features: 31, blockLength: 50, textMax: 200, imageLimit: 25000,
      voiceLimit: 9000, fileLimit: 25000, txXid: 0, rxXid: 0, call: "DK5EN-1" }));
    await flush();
    late([{ type: "send", frame: buildRxAck(5, 0) }]);
    await adv(1_000);
    expect(k.sent.filter((f) => opOf(f) === RX_ACK)).toHaveLength(0);
  });

  it("an object that is reported twice is stored once", async () => {
    const k = kit();
    await up(k);
    const e: TransferEffect = {
      type: "stored", objectId: 5, key: { sender: "DL1ABC", xid: 7, digestHex: "00" },
      meta: { kind: Kind.file, format: 0, size: 1, blockLength: 50, name: "a" },
    };
    vi.spyOn(Transfers.prototype, "frameParts").mockImplementationOnce(() => [Promise.resolve([e, e])]);
    k.s.onFrame(nodeBytes({ op: "txNeed", xid: 5, index: 0, count: 1 }));
    await flush();
    expect(k.stored).toHaveLength(1);
  });

  it("TX_DATA of other calls does not overtake TX_START while addSent() runs", async () => {
    const k = kit();
    await up(k);
    const g = gate();
    k.db.addGate = g.promise;
    const p = k.s.startObject(objParams());
    await flush();
    const xid = (k.xids.rows[0] as { xid: number }).xid;
    k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: 0, count: 3 })); // the node asks early
    await flush();
    expect(k.sent.filter((f) => opOf(f) === TX_DATA)).toHaveLength(0);
    g.open();
    await p;
    await flush();
    const ops = k.sent.map(opOf);
    expect(ops).toContain(TX_START);
    expect(ops.indexOf(TX_DATA)).toBe(-1);
  });
});

describe("the state of an own object in the database", () => {
  it("a state that arrives while addSent() runs is written when the id is known", async () => {
    const k = kit();
    await up(k);
    const g = gate();
    k.db.addGate = g.promise;
    const p = k.s.startObject(objParams()).then(() => null, (e: unknown) => e);
    await flush();
    const xid = (k.xids.rows[0] as { xid: number }).xid;
    await k.s.cancelObject(0, xid);
    expect(k.db.objStates).toEqual([]);
    g.open();
    await p;
    await adv(1_000);
    expect(k.db.objStates).toEqual([{ id: 101, state: "cancelled", reason: 7 }]);
  });

  it("one failed write of the final state is tried again from the tick", async () => {
    const w = new Wired();
    await w.connect();
    w.k.db.failState = "done";
    await w.k.s.startObject(objParams());
    await w.run(() => w.k.progress.at(-1)?.p.state === "done");
    await flush();
    expect(w.k.db.objStates.some((s) => s.state === "done")).toBe(false);
    await adv(RETRY_MS + 1_000);
    expect(w.k.db.objStates.at(-1)?.state).toBe("done");
    expect(w.k.logs.some((l) => l.includes("object state not stored"))).toBe(true);
  });

  it("a record is freed when its final state is written", async () => {
    const w = new Wired();
    await w.connect();
    await w.k.s.startObject(objParams());
    expect(recsOf(w.k)).toBe(1);
    await w.run(() => w.k.progress.at(-1)?.p.state === "done");
    await flush();
    expect(recsOf(w.k)).toBe(0);
  });

  it("a database that never takes the state is given up after a number of tries", async () => {
    const calls: string[] = [];
    const logs: string[] = [];
    const store = {
      addSent: async () => 5,
      setSentState: async (_id: number, state: string) => { calls.push(state); throw new Error("busy"); },
    };
    const o = new SentObjects(store, (l, m) => logs.push(`${l} ${m}`), () => Date.now());
    await o.add({ xid: 9, peer: "DL1ABC", ownCall: "DK5EN-1", meta: { kind: Kind.file, format: 0, size: 1, blockLength: 50, name: "a" }, data: new Uint8Array(1) });
    const p: TransferProgress = { direction: 0, xid: 9, peer: "DL1ABC", state: "done", reason: 0, done: 1, total: 1, meta: null };
    expect(o.progress(p)).toBe(5);
    for (let i = 0; i < RETRIES_MAX + 5; i += 1) {
      await flush();
      await vi.advanceTimersByTimeAsync(RETRY_MS);
      o.tick();
    }
    await flush();
    expect(calls).toHaveLength(RETRIES_MAX);
    expect(logs.some((l) => l.includes("given up"))).toBe(true);
  });
});
