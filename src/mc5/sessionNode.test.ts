// The session and the node: a transfer that ends while it is stored, another node, a link that is gone, start and stop,
// a STATE that cannot be read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildQuery } from "./link";
import { Mc5Error } from "./sessionTypes";
import { adv, flush, kit, nodeBytes, objParams, opOf, stateBytes, textParams, up } from "./sessionKit";
import type { Kit } from "./sessionKit";
import { gate, offerFrame } from "./transferFake";

const ASK_AGAIN_MS = 60_000;
const QUERY = buildQuery()[2] as number;
const TX_START = 0x03;
const TX_DATA = 0x04;
const SEND_TEXT = 0x02;
const OTHER = Uint8Array.from([5, 0x4d, 8, 0, 0]); // a frame that is no text and no TX (a proof)
const queries = (k: Kit): number => k.sent.filter((f) => opOf(f) === QUERY).length;
const badState = (): Uint8Array => { const b = stateBytes(); b[4] = 7; return b; };
const outStates = (k: Kit): string[] => k.progress.filter((x) => x.p.direction === 0).map((x) => x.p.state);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("a transfer that ends while addSent() runs", () => {
  for (const how of ["cancel", "mode 4", "mode 4 and back"]) {
    it(`${how}: no TX_START, no "waiting", the final state is stored, the call rejects with "ended"`, async () => {
      const k = kit();
      await up(k);
      const g = gate();
      k.db.addGate = g.promise;
      const result = k.s.startObject(objParams()).then(() => null, (e: unknown) => e);
      await flush();
      const xid = (k.xids.rows[0] as { xid: number }).xid;
      if (how === "cancel") await k.s.cancelObject(0, xid);
      else {
        k.s.onFrame(stateBytes({ listen: 4 }));
        await flush();
        if (how === "mode 4 and back") {
          k.s.onFrame(stateBytes());
          await flush();
        }
      }
      g.open();
      const err = await result;
      await adv(60_000);
      expect(err).toBeInstanceOf(Mc5Error);
      expect((err as Mc5Error).reason).toBe("ended");
      expect(k.sent.filter((f) => opOf(f) === TX_START)).toHaveLength(0);
      expect(outStates(k)).not.toContain("waiting");
      const last = k.db.objStates.at(-1);
      expect(last).toBeDefined();
      expect(["cancelled", "failed"]).toContain(last?.state);
    });
  }

  it("an object sent while the start still reads the database is stored after the old ones are marked as failed", async () => {
    const k = kit();
    const g = gate();
    k.db.loadGate = g.promise;
    void k.s.start();
    k.s.connected(true);
    k.s.onFrame(stateBytes());
    const result = k.s.startObject(objParams());
    await flush();
    g.open();
    await result;
    expect(k.calls.filter((c) => c === "failRunning" || c === "addSent")).toEqual(["failRunning", "addSent"]);
  });

  it("a transfer that runs on is not touched: the call returns and TX_START goes out", async () => {
    const k = kit();
    await up(k);
    const g = gate();
    k.db.addGate = g.promise;
    const result = k.s.startObject(objParams());
    await flush();
    g.open();
    const r = await result;
    await flush();
    expect(r.objectId).not.toBeNull();
    expect(k.sent.filter((f) => opOf(f) === TX_START)).toHaveLength(1);
  });
});

describe("another node", () => {
  const TX_BLOCKS = 3;

  async function busy(k: Kit): Promise<{ xid: number; from: number; release: () => void }> {
    await up(k, { call: "DK5EN-1" });
    const { xid } = await k.s.startObject(objParams());
    await flush();
    const hold = gate();
    k.net.delay = hold.promise; // writes pile up in the queue
    const from = k.sent.length;
    for (let i = 0; i < TX_BLOCKS; i += 1) k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: i * 3, count: 3 }));
    await flush();
    return { xid, from, release: () => { k.net.delay = null; hold.open(); } };
  }

  it("the outgoing transfer ends, the queue is emptied, the texts end, nothing goes on through the new node", async () => {
    const k = kit();
    const { from, release } = await busy(k);
    await k.s.sendText(textParams("hello"));
    k.s.sendFrame(OTHER);
    k.s.sendFrame(OTHER);
    k.s.onFrame(stateBytes({ call: "OE1XYZ-9" }));
    await flush();
    expect(outStates(k).at(-1)).toBe("failed");
    expect(k.texts.at(-1)?.state).toBe("not_confirmed");
    expect(k.texts.at(-1)?.reason).toBe("node_changed");
    release();
    await adv(60_000);
    const after = k.sent.slice(from);
    expect(after.filter((f) => opOf(f) === TX_DATA).length).toBeLessThanOrEqual(1); // the one that was in flight
    expect(after.filter((f) => opOf(f) === TX_START)).toHaveLength(0);
    expect(after.filter((f) => opOf(f) === SEND_TEXT)).toHaveLength(0);
    expect(after.filter((f) => opOf(f) === OTHER[2])).toHaveLength(0); // the queue is empty
    expect(k.s.status().call).toBe("OE1XYZ-9");
  });

  it("the call is compared with the one the transfer started under, not with the last STATE", async () => {
    const k = kit();
    await up(k, { call: "DK5EN-1" });
    const { xid } = await k.s.startObject(objParams());
    k.s.onFrame(badState()); // the old call is forgotten by the status ...
    await flush();
    expect(k.s.status().call).toBe("");
    k.s.onFrame(stateBytes({ call: "OE1XYZ-9" }));
    await flush();
    expect(outStates(k).at(-1)).toBe("failed");
    const n = k.sent.length;
    k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: 0, count: 3 }));
    await adv(60_000);
    expect(k.sent.slice(n).filter((f) => opOf(f) === TX_DATA)).toHaveLength(0);
  });

  it("a transfer that is only being started when the node changes does not go to the new node", async () => {
    const k = kit();
    await up(k, { call: "DK5EN-1" });
    const g = gate();
    k.xids.gateAdd = g.promise; // transfers.start() waits for the number to be kept
    const result = k.s.startObject(objParams()).then(() => null, (e: unknown) => e);
    await flush();
    k.s.onFrame(stateBytes({ call: "OE1XYZ-9" }));
    await flush();
    g.open();
    const err = await result;
    await adv(60_000);
    expect((err as Mc5Error).reason).toBe("ended");
    expect(k.sent.filter((f) => opOf(f) === TX_START)).toHaveLength(0);
    expect(outStates(k).at(-1)).toBe("failed");
  });

  it("the same call (the features changed) does not end anything", async () => {
    const k = kit();
    await up(k, { call: "DK5EN-1" });
    await k.s.startObject(objParams());
    await flush();
    k.s.onFrame(stateBytes({ call: "DK5EN-1", features: 5 }));
    await flush();
    expect(outStates(k)).toEqual(["waiting"]);
  });

  it("an incoming transfer of the old node ends as well, without a frame to the new one", async () => {
    const k = kit();
    await up(k, { call: "DK5EN-1" });
    k.s.onFrame(nodeBytes(offerFrame()));
    await flush();
    expect(k.progress.some((x) => x.p.direction === 1)).toBe(true);
    const n = k.sent.length;
    k.s.onFrame(stateBytes({ call: "OE1XYZ-9" }));
    await adv(30_000);
    expect(k.progress.filter((x) => x.p.direction === 1).at(-1)?.p.state).toBe("cancelled");
    expect(k.sent.slice(n)).toEqual([]);
  });

  it("a node that changes while the link is down: the STATE after the link is new ends the transfer", async () => {
    const k = kit();
    await up(k, { call: "DK5EN-1" });
    await k.s.startObject(objParams());
    await flush();
    k.s.connected(false);
    k.s.connected(true);
    await flush();
    k.s.onFrame(stateBytes({ call: "OE1XYZ-9" }));
    await adv(5_000);
    expect(outStates(k).at(-1)).toBe("failed");
  });
});

describe("a link that is gone", () => {
  it("a late STATE does not make the session available; the frame counts as handled", async () => {
    const k = kit();
    await up(k);
    k.s.connected(false);
    k.statuses.length = 0;
    expect(k.s.onFrame(stateBytes({ call: "OLD-1" }))).toBe(true);
    await flush();
    expect(k.s.status().available).toBe(false);
    expect(k.s.status().call).toBe("DK5EN-1");
    expect(k.statuses).toEqual([]);
  });

  it("a late STATE that cannot be read changes nothing and asks nothing", async () => {
    const k = kit();
    await up(k);
    k.s.connected(false);
    const n = k.sent.length;
    expect(k.s.onFrame(badState())).toBe(true);
    await adv(10_000);
    expect(k.s.status().call).toBe("DK5EN-1");
    expect(k.sent.length).toBe(n);
  });
});

describe("start and stop", () => {
  it("start, stop, start in quick order leaves one timer", async () => {
    const k = kit();
    const first = k.s.start();
    k.s.stop();
    const second = k.s.start();
    await first;
    await second;
    expect(vi.getTimerCount()).toBe(1);
    k.s.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after stop() nothing is accepted and nothing is written", async () => {
    const k = kit();
    await up(k);
    k.s.stop();
    const n = k.sent.length;
    await expect(k.s.sendText(textParams("x"))).rejects.toMatchObject({ reason: "not_available" });
    await expect(k.s.startObject(objParams())).rejects.toMatchObject({ reason: "not_available" });
    expect(k.s.sendFrame(Uint8Array.from([5, 0x4d, 8, 0, 0]))).toBe(false);
    await adv(10_000);
    expect(k.sent.length).toBe(n);
    k.s.connected(false);
    k.s.connected(true); // its QUERY is refused as well
    await adv(10_000);
    expect(k.sent.length).toBe(n);
  });

  it("start, stop, start with the link up: one QUERY round, one timer", async () => {
    const k = kit();
    k.s.connected(true);
    const first = k.s.start();
    k.s.stop();
    k.s.connected(false);
    k.s.connected(true);
    const second = k.s.start();
    await first;
    await second;
    await adv(1_000);
    expect(queries(k)).toBe(2); // the one of the first connected(), the one after the restart
    expect(vi.getTimerCount()).toBe(1);
  });

  it("a session that was stopped works again after start()", async () => {
    const k = kit();
    await up(k);
    k.s.stop();
    await k.s.start();
    expect(k.s.sendFrame(Uint8Array.from([5, 0x4d, 8, 0, 0]))).toBe(true);
    await flush();
    expect((await k.s.sendText(textParams("again"))).state).toBe("waiting");
  });
});

describe("a STATE that cannot be read", () => {
  it("asks again (three QUERY, as at the start), at most once a minute", async () => {
    const k = kit();
    await up(k);
    const n = queries(k);
    k.s.onFrame(badState());
    await adv(1_000);
    expect(queries(k)).toBe(n + 1);
    await adv(10_000); // nobody answers: three in all
    expect(queries(k)).toBe(n + 3);
    k.s.onFrame(badState()); // too soon for another round
    await adv(20_000);
    expect(queries(k)).toBe(n + 3);
    await adv(ASK_AGAIN_MS);
    k.s.onFrame(badState());
    await adv(1_000);
    expect(queries(k)).toBe(n + 4);
  });
});
