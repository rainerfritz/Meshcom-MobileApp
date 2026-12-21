// The seams of the session: another node and back, a frozen app, a slow or failing database, a clock that goes back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeepAwakeGuard, LINK_DOWN_MS } from "./keepAwake";
import { adv, flush, fr, kit, nodeBytes, objParams, opOf, queueRig, stateBytes, textParams, up } from "./sessionKit";
import type { Kit } from "./sessionKit";
import { gate, offerFrame } from "./transferFake";
import type { NodeFrame, TextEntry, TransferProgress } from "./types";

const A = "DK5EN-1", B = "OE1XYZ-9";
const QUERY = 0x01, TEXT = 0x02, CANCEL = 0x05, DONE = 0x07, HAVE = 0x0a;
const ops = (k: Kit, from = 0): number[] => k.sent.slice(from).map(opOf);
const txState = (xid: number, state: number, done: number): Uint8Array => nodeBytes({ op: "txState", xid, state, reason: 0, done, total: 40 } as NodeFrame);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("another node", () => {
  it("an object that comes in goes on when the first node is back: the parts stay and no CANCEL is sent", async () => {
    const k = kit();
    await up(k, { call: A });
    const o = offerFrame();
    k.s.onFrame(nodeBytes(o));
    await flush();
    k.s.onFrame(nodeBytes({ op: "rxData", xid: o.xid, index: 0, data: new Uint8Array(o.blockLength) }));
    await flush();
    const drop = vi.spyOn(k.blocks, "drop");
    for (const call of [B, A]) {
      k.s.connected(false);
      k.s.connected(true);
      await flush();
      k.s.onFrame(stateBytes({ call, rxXid: call === A ? o.xid : 0 }));
      await adv(60_000);
    }
    const n = k.sent.length;
    k.s.onFrame(nodeBytes(o));
    await flush();
    expect(drop).not.toHaveBeenCalled();
    expect(ops(k)).not.toContain(CANCEL);
    const have = k.sent.slice(n).find((f) => opOf(f) === HAVE);
    expect((have as Uint8Array)[5]).toBe(0x80); // block 0 is still there
  });

  it("the late end of an object of the old node does not end a new one on the new node", async () => {
    const k = kit();
    await up(k, { call: A });
    const g = gate();
    k.db.addGate = g.promise;
    const old = k.s.startObject(objParams()).catch((e: Error) => e);
    await flush();
    k.s.onFrame(stateBytes({ call: B }));
    await flush();
    k.db.addGate = null;
    const { xid } = await k.s.startObject(objParams(900));
    await flush();
    g.open();
    expect(await old).toBeInstanceOf(Error);
    await adv(3_000);
    expect(k.progress.filter((x) => x.p.xid === xid).at(-1)?.p.state).toBe("waiting");
  });

  it("RX_DONE of an object of the old node is not repeated to the new one", async () => {
    const k = kit();
    await up(k, { call: A });
    k.blocks.open = async () => new Uint8Array(32).fill(255);
    k.blocks.finish = async () => 7;
    k.s.onFrame(nodeBytes(offerFrame()));
    await adv(1_000);
    expect(ops(k)).toContain(DONE);
    k.s.onFrame(stateBytes({ call: B }));
    const n = k.sent.length;
    await adv(60_000);
    expect(ops(k, n)).not.toContain(DONE);
  });

  it("an effect that was on its way for the old node does not reach the new one", async () => {
    const k = kit();
    await up(k, { call: A });
    const g = gate();
    k.blocks.open = async () => { await g.promise; return new Uint8Array(32); };
    k.s.onFrame(nodeBytes(offerFrame()));
    await flush();
    k.s.onFrame(stateBytes({ call: B }));
    g.open();
    await adv(2_000);
    expect(ops(k)).not.toContain(HAVE);
  });
});

describe("a frozen app", () => {
  for (const first of [true, false]) {
    it(`a text that waited 20 minutes in the queue (${first ? "first copy" : "repeat"}) does not go out`, async () => {
      const k = kit();
      await up(k);
      const g = gate();
      if (!first) {
        await k.s.sendText(textParams("x", 2));
        await flush();
      }
      k.net.delay = g.promise;
      k.s.sendFrame(fr(8)); // in flight, the text waits behind it
      await flush();
      if (first) await k.s.sendText(textParams("x", 2));
      else await adv(5_500);
      const n = k.sent.length;
      vi.setSystemTime(Date.now() + 20 * 60_000);
      g.open();
      await adv(3_000);
      expect(ops(k, n)).not.toContain(TEXT);
      expect(k.texts.at(-1)?.state).not.toBe("waiting");
    });
  }

  it("a repeat counts from the first sending: the node has forgotten the text after a minute", async () => {
    const r = queueRig(10);
    r.q.push([fr(TEXT, 7)], 3);
    await r.finish();
    await adv(40_000); // the link was away
    r.q.push([fr(0x04, 1)], 2); // hangs
    r.q.push([fr(TEXT, 7)], 3);
    await flush();
    vi.setSystemTime(Date.now() + 20_000);
    await r.finish();
    expect(r.order().filter((o) => o.startsWith("2."))).toHaveLength(1);
  });

  it("a half sent item is not pushed out of a full queue", async () => {
    const r = queueRig(3);
    r.q.push([fr(TEXT, 1), fr(TEXT, 2)], 3); // piece 1 in flight
    r.q.push([fr(0x04, 3)], 2);
    r.q.push([fr(0x04, 4)], 2);
    expect(r.q.push([fr(CANCEL, 5)], 0)).toBe(true); // room comes from a block
    for (let i = 0; i < 5; i += 1) await r.finish();
    expect(r.order()).toContain("2.2");
  });
});

describe("a slow or failing database", () => {
  it("QUERY and the repeat of a text do not wait for the texts of the last run", async () => {
    const k = kit();
    k.db.loadGate = gate().promise;
    void k.s.start();
    k.s.connected(true);
    await adv(4_000);
    expect(ops(k).filter((op) => op === QUERY).length).toBeGreaterThanOrEqual(2);
    k.s.onFrame(stateBytes());
    await k.s.sendText(textParams("help", 2));
    await adv(6_000);
    expect(ops(k).filter((op) => op === TEXT)).toHaveLength(2);
  });

  it("texts that are read after more than 10 s are still shown", async () => {
    const k = kit();
    const g = gate();
    k.db.loadGate = g.promise;
    k.db.loaded = [{ id: 5, ref: 9, state: "waiting", reason: null, dst: "*", text: "old", priority: 1, sign: false, at: Date.now() - 1_000, msgId: null } as TextEntry];
    void k.s.start();
    await adv(12_000);
    g.open();
    await adv(1_000);
    expect(k.texts.find((t) => t.id === 5)?.state).toBe("not_confirmed");
  });

  it("an object stored after more than 10 s still gets its final state", async () => {
    for (const late of [false, true]) { // the id comes before or after the end of the transfer
      const k = kit();
      await up(k);
      const g = gate();
      k.db.addGate = g.promise;
      const p = k.s.startObject(objParams());
      await adv(11_000);
      const { xid } = await p;
      if (!late) { g.open(); await flush(); }
      k.s.onFrame(txState(xid, 3, 40));
      await adv(1_000);
      if (late) { g.open(); await flush(); }
      await adv(6_000);
      expect(k.db.objStates.at(-1)).toMatchObject({ id: 101, state: "done" });
    }
  });

  it("25 failed writes during a transfer do not lose its end, and are not more than one in 5 s", async () => {
    const k = kit();
    await up(k);
    const { xid } = await k.s.startObject(objParams());
    let bad = true, tries = 0, endFails = 3;
    Object.defineProperty(k.db, "failState", { get: () => { tries += 1; if (bad) return "in_progress"; endFails -= 1; return endFails >= 0 ? "done" : null; }, set: () => undefined });
    for (let i = 1; i <= 130; i += 1) {
      k.s.onFrame(txState(xid, 2, Math.min(i, 39)));
      await adv(1_000);
    }
    expect(tries).toBeLessThanOrEqual(28);
    expect(tries).toBeGreaterThan(20);
    bad = false;
    k.s.onFrame(txState(xid, 3, 40));
    await adv(30_000);
    expect(k.db.objStates.at(-1)).toMatchObject({ state: "done" }); // the end is tried again as well
  });
});

it("a clock set back by an hour while the link is down does not hold the screen for an hour", async () => {
  let t = 1e12;
  const allowSleep = vi.fn(async () => undefined);
  const g = new KeepAwakeGuard({ keepAwake: async () => undefined, allowSleep }, () => t);
  g.onTransfer({ direction: 0, xid: 1, peer: A, state: "in_progress", reason: 0, done: 0, total: 3, meta: null } as TransferProgress);
  await flush();
  g.linkChanged(false);
  t -= 3_600_000;
  g.tick();
  t += LINK_DOWN_MS + 1_000;
  g.tick();
  await flush();
  expect(allowSleep).toHaveBeenCalled();
});
