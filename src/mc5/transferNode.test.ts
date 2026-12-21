// The fake node itself: it must answer as the firmware does, or the tests built on it prove nothing.
import { describe, expect, it } from "vitest";
import { buildCancel, buildQuery, buildRxAck, buildRxDone, buildRxHave, buildTxData, buildTxStart } from "./link";
import { Kind } from "./types";
import type { NodeFrame } from "./types";
import { NODE_ASKS, NODE_NUMBER_MEMORY, FakeNode } from "./transferNode";
import { sample, sha256 } from "./transferFake";

const data = sample(120);
const start = (xid: number): Uint8Array =>
  buildTxStart({ xid, kind: Kind.file, format: 0, size: 120, digest: sha256(data).slice(0, 8), dest: "DL1ABC", name: "a.bin" });
const take = (n: FakeNode): NodeFrame[] => n.out.splice(0);
const ticks = (n: FakeNode, count: number): NodeFrame[] => {
  const all: NodeFrame[] = [];
  for (let i = 0; i < count; i += 1) {
    n.tick();
    all.push(...take(n));
  }
  return all;
};
const error = (op: number, ref: number, reason: number): NodeFrame => ({ op: "error", operation: op, ref, reason });

describe("TX_START", () => {
  it("an accepted TX_START gets no answer; the receiver's TX_STATE and TX_NEED come after the delay", () => {
    const n = new FakeNode();
    n.receive(start(5));
    expect(take(n)).toEqual([]);
    expect(ticks(n, 44)).toEqual([]);
    const after = ticks(n, 1);
    expect(after.map((f) => f.op)).toEqual(["txState", "txNeed"]);
    expect(after[0]).toMatchObject({ state: 1 });
  });

  it("ERROR 2 while an outgoing transfer runs, also for the same number", () => {
    const n = new FakeNode();
    n.receive(start(5));
    n.receive(start(5));
    n.receive(start(6));
    expect(take(n)).toEqual([error(0x03, 5, 2), error(0x03, 6, 2)]);
  });

  it("ERROR 2 while another app's transfer runs; its number is in STATE", () => {
    const n = new FakeNode();
    n.busySteps = 3;
    n.receive(start(5));
    n.receive(buildQuery());
    const [e, s] = take(n);
    expect(e).toEqual(error(0x03, 5, 2));
    expect(s).toMatchObject({ op: "state", txXid: 777 });
  });

  it("ERROR 10 for a used number for 10 minutes; an older one is accepted anew", () => {
    const n = new FakeNode();
    n.receive(start(5));
    n.receive(buildCancel(5, 0));
    expect(take(n)).toEqual([]);
    n.receive(start(5));
    expect(take(n)).toEqual([error(0x03, 5, 10)]);
    ticks(n, NODE_NUMBER_MEMORY - 1);
    n.receive(start(5));
    expect(take(n)).toEqual([error(0x03, 5, 10)]);
    ticks(n, 1);
    n.receive(start(5));
    expect(take(n)).toEqual([]);
    expect(n.tx?.xid).toBe(5);
  });

  it("only reboot() forgets the numbers, and the node listens in mode 4 afterwards", () => {
    const n = new FakeNode();
    n.receive(start(5));
    n.receive(buildCancel(5, 0));
    n.reboot();
    expect(n.mode).toBe(4);
    n.receive(start(5));
    expect(take(n)).toEqual([error(0x03, 5, 9)]);
    n.mode = 5;
    n.receive(start(5));
    expect(take(n)).toEqual([]);
  });

  it("QUERY is answered with STATE holding the running outgoing number, 0 for none", () => {
    const n = new FakeNode();
    n.receive(buildQuery());
    n.receive(start(5));
    n.receive(buildQuery());
    expect(take(n).map((f) => (f.op === "state" ? f.txXid : -1))).toEqual([0, 5]);
  });

  it("CANCEL of a number the node does not hold gets ERROR 11", () => {
    const n = new FakeNode();
    n.receive(buildCancel(9, 0));
    expect(take(n)).toEqual([error(0x05, 9, 11)]);
  });
});

describe("asking for blocks", () => {
  it("a block asked for and not delivered: asked again every 3 s, 8 asks, then the node cancels", () => {
    const n = new FakeNode();
    n.startDelay = 0;
    n.receive(start(5));
    const frames = ticks(n, 1 + 3 * (NODE_ASKS - 1) + 3);
    expect(frames.filter((f) => f.op === "txNeed" && f.index === 0)).toHaveLength(NODE_ASKS);
    expect(frames.at(-1)).toMatchObject({ op: "txState", state: 6, reason: 6 });
    expect(n.tx).toBeNull();
  });

  it("a delivered block starts the count again", () => {
    const n = new FakeNode();
    n.startDelay = 0;
    n.receive(start(5));
    ticks(n, 10);
    n.receive(buildTxData(5, 0, data.slice(0, 50)));
    ticks(n, 3 * (NODE_ASKS - 2));
    expect(n.tx).not.toBeNull();
  });

  it("ERROR 11 for TX_DATA of an unknown number, ERROR 10 for a block that was not asked", () => {
    const n = new FakeNode();
    n.receive(buildTxData(5, 0, data.slice(0, 50)));
    expect(take(n)).toEqual([error(0x04, 5, 11)]);
    n.startDelay = 0;
    n.receive(start(5));
    ticks(n, 1);
    n.receive(buildTxData(5, 9, data.slice(0, 50)));
    expect(take(n)).toEqual([error(0x04, 5, 10)]);
  });
});

describe("receiving", () => {
  it("RX_DONE is ignored silently while an RX_ACK is missing; the block comes again", () => {
    const n = new FakeNode();
    n.offer(7, data);
    take(n);
    n.receive(buildRxHave(7, new Uint8Array(32)));
    n.receive(buildRxAck(7, 0));
    n.receive(buildRxAck(7, 1));
    n.receive(buildRxDone(7, true));
    expect(take(n)).toEqual([]);
    expect(n.rxResult).toBeNull();
    const again = ticks(n, 1);
    expect(again.some((f) => f.op === "rxData" && f.index === 2)).toBe(true);
    n.receive(buildRxAck(7, 2));
    n.receive(buildRxDone(7, true));
    expect(take(n).map((f) => f.op)).toEqual(["rxState"]);
    expect(n.rxResult).toBe(0);
  });

  it("RX_DONE for an unknown number gets ERROR 11", () => {
    const n = new FakeNode();
    n.receive(buildRxDone(7, true));
    expect(take(n)).toEqual([error(0x07, 7, 11)]);
  });
});

describe("the order of frames", () => {
  it("ERROR and STATE leave before TX_STATE: they can overtake the final state", () => {
    const n = new FakeNode();
    n.out.push({ op: "txState", xid: 5, state: 3, reason: 0, done: 3, total: 3 });
    n.receive(buildTxData(6, 0, data.slice(0, 50)));
    n.receive(buildQuery());
    expect(take(n).map((f) => f.op)).toEqual(["error", "state", "txState"]);
  });
});
