// The session against the fake node of transferNode.ts: whole objects both ways, a link that drops, a send that is slow or
// fails, a database that is slow or fails, a mode change in the middle.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Kind } from "./types";
import { flush, nodeBytes, opOf, Wired, xidOf } from "./sessionKit";
import { Transfers } from "./transfer";
import { gate, offerFrame, same, sample } from "./transferFake";

const data = sample(2000);
const TX_START = 0x03;
const TX_DATA = 0x04;
const QUERY = 0x01;
const startOut = (w: Wired, d = data): Promise<{ xid: number; objectId: number | null }> =>
  w.k.s.startObject({ dest: "DL1ABC", kind: Kind.image, format: 1, name: "p.jpg", data: d });
const finishedOut = (w: Wired, d = data): boolean => w.node.got !== null && same(w.node.got, d) && w.k.progress.at(-1)?.p.state === "done";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a whole object out through the session", () => {
  it("clean link: addSent before TX_START, the state follows to done, one TX_START", async () => {
    const w = new Wired();
    await w.connect();
    const r = await startOut(w);
    expect(r.objectId).toBe(101);
    await w.run(() => finishedOut(w));
    expect(w.k.calls.indexOf("addSent")).toBeLessThan(w.k.calls.indexOf(`send ${TX_START}`));
    expect(w.node.txStarts).toBe(1);
    expect(w.k.db.objStates.at(-1)).toMatchObject({ id: 101, state: "done" });
    expect(w.k.db.failRunning).toBe(1);
    expect(w.k.progress.every((x) => x.id === 101)).toBe(true);
  });

  it("link drops in the middle (also a short one): the object arrives", async () => {
    const w = new Wired();
    await w.connect();
    await startOut(w);
    await w.run(() => w.node.tx !== null && w.node.tx.blocks.size > 5);
    await w.drop(10);
    await w.run(() => w.node.tx !== null && w.node.tx.blocks.size > 15);
    w.k.s.connected(false); // up, down, up with no frame in between
    w.k.s.connected(true);
    w.k.s.connected(false);
    w.k.s.connected(true);
    await w.run(() => finishedOut(w));
    expect(w.k.db.objStates.at(-1)?.state).toBe("done");
  });

  it("a slow database holds TX_START back until addSent answers; a failing one does not stop the transfer", async () => {
    const w = new Wired();
    await w.connect();
    const g = gate();
    w.k.db.addGate = g.promise;
    const pending = startOut(w);
    await flush();
    for (let i = 0; i < 5; i += 1) await w.step();
    expect(w.k.sent.some((f) => opOf(f) === TX_START)).toBe(false);
    g.open();
    await pending;
    await w.run(() => finishedOut(w));
    expect(w.node.txStarts).toBe(1);

    const v = new Wired();
    await v.connect();
    v.k.db.addFails = true;
    expect((await startOut(v)).objectId).toBeNull();
    await v.run(() => finishedOut(v));
    expect(v.k.logs.some((l) => l.includes("object not stored"))).toBe(true);
    expect(v.k.db.objStates).toEqual([]);
  });

  it("a send that fails and one that is slow: the modules repeat, the object arrives", async () => {
    const w = new Wired();
    await w.connect();
    await startOut(w);
    await w.run(() => w.node.tx?.ready === true);
    w.k.net.fail = true;
    for (let i = 0; i < 12; i += 1) await w.step();
    w.k.net.fail = false;
    const slow = gate();
    w.k.net.delay = slow.promise;
    for (let i = 0; i < 4; i += 1) await w.step();
    w.k.net.delay = null;
    slow.open();
    await w.run(() => finishedOut(w));
    expect(same(w.node.got, data)).toBe(true);
  });

  it("a write that hangs for ever does not block the queue for ever", async () => {
    const w = new Wired();
    await w.connect();
    w.k.net.hang = true;
    await w.k.s.sendText({ text: "one", dst: "DL1ABC", priority: 0, sign: false });
    await flush();
    w.k.net.hang = false;
    await vi.advanceTimersByTimeAsync(11_000);
    const before = w.k.sent.length;
    w.k.s.configDone();
    await flush();
    expect(w.k.sent.length).toBeGreaterThan(before);
  });

  it("TX_DATA queued for a cancelled transfer is dropped, CANCEL goes first", async () => {
    const w = new Wired();
    await w.connect();
    const { xid } = await startOut(w);
    await w.run(() => w.node.tx?.ready === true);
    const hold = gate();
    w.k.net.delay = hold.promise; // the first write waits, the rest piles up behind it
    for (let i = 0; i < 4; i += 1) {
      w.k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: i * 3, count: 3 }));
      await flush();
    }
    await w.k.s.cancelObject(0, xid);
    await flush();
    w.k.net.delay = null;
    const from = w.k.sent.length;
    hold.open();
    await flush();
    await vi.advanceTimersByTimeAsync(100);
    const after = w.k.sent.slice(from);
    expect(after.some((f) => opOf(f) === 0x05 && xidOf(f) === xid)).toBe(true);
    expect(after.filter((f) => opOf(f) === TX_DATA && xidOf(f) === xid).length).toBeLessThanOrEqual(1);
  });
});

describe("a whole object in through the session", () => {
  it("link drops in the middle: stored once, the data is right", async () => {
    const w = new Wired();
    await w.connect();
    const d = sample(1500);
    w.node.offer(77, d);
    await w.run(() => w.k.blocks.puts >= 8);
    await w.drop(8);
    await w.run(() => w.k.stored.length > 0);
    for (let i = 0; i < 20; i += 1) await w.step();
    expect(w.k.stored.length).toBe(1);
    expect(same(w.k.blocks.done[0]?.data, d)).toBe(true);
    expect(w.k.progress.some((x) => x.p.direction === 1 && x.p.state === "done" && x.id === w.k.stored[0]?.objectId)).toBe(true);
  });

  it("slow storage of an incoming block does not hold back TX_DATA of the outgoing object", async () => {
    const w = new Wired();
    w.node.startDelay = 1;
    await w.connect();
    const slow = gate();
    w.k.blocks.gate = slow.promise;
    w.node.offer(77, sample(500));
    await startOut(w);
    await w.run(() => w.node.got !== null);
    expect(same(w.node.got, data)).toBe(true);
    expect(w.k.stored.length).toBe(0);
    slow.open();
  });

  it("a failing storage is logged without the name of the object", async () => {
    const w = new Wired();
    await w.connect();
    w.k.blocks.openThrows = true;
    w.k.s.onFrame(nodeBytes(offerFrame({ name: "SECRETNAME.bin", sender: "DL9XYZ" })));
    await flush();
    for (let i = 0; i < 12; i += 1) await w.step();
    expect(w.k.logs.join("\n")).not.toContain("SECRETNAME");
    expect(w.k.stored.length).toBe(0);
  });
});

describe("rules of the session", () => {
  it("a rejected promise of the transfer logic is logged and nothing else stops", async () => {
    const w = new Wired();
    await w.connect();
    const spy = vi.spyOn(Transfers.prototype, "frameParts").mockImplementationOnce(() => [Promise.reject(new Error("SECRETNAME"))]);
    w.k.s.onFrame(nodeBytes({ op: "txNeed", xid: 5, index: 0, count: 1 }));
    await flush();
    expect(w.k.logs.some((l) => l.includes("transfer step failed"))).toBe(true);
    expect(w.k.logs.join("\n")).not.toContain("SECRETNAME");
    expect(spy).toHaveBeenCalledTimes(1);
    await startOut(w);
    await w.run(() => finishedOut(w));
  });

  it("linkLost() on every disconnect", async () => {
    const w = new Wired();
    await w.connect();
    const spy = vi.spyOn(Transfers.prototype, "linkLost");
    w.k.s.connected(false);
    w.k.s.connected(false);
    w.k.s.connected(true);
    w.k.s.connected(false);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("the mode changes in the middle: nothing but QUERY leaves in mode 4, the session works again in mode 5", async () => {
    const w = new Wired();
    await w.connect();
    await startOut(w);
    await w.run(() => w.node.tx !== null && w.node.tx.blocks.size > 5);
    w.node.mode = 4;
    w.node.hello();
    await w.step();
    await w.step();
    expect(w.k.s.status().available).toBe(false);
    const from = w.k.sent.length;
    for (let i = 0; i < 20; i += 1) await w.step();
    expect(w.k.sent.slice(from).filter((f) => opOf(f) !== QUERY)).toEqual([]);
    w.node.mode = 5;
    w.k.s.configDone();
    await w.run(() => w.k.s.status().available);
    await w.run(() => ["done", "failed"].includes(w.k.progress.at(-1)?.p.state ?? ""), 4000);
    expect(w.k.db.objStates.length).toBeGreaterThan(0);
  });

  it("an object offered by a blocked station is refused with CANCEL", async () => {
    const w = new Wired();
    await w.connect();
    w.k.blocked.add("DL1ABC");
    w.node.offer(77, sample(100));
    await w.step();
    await w.step();
    expect(w.k.sent.some((f) => opOf(f) === 0x05)).toBe(true);
  });
});
