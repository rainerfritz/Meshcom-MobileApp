// Outgoing transfer: silence, ERROR 2, ERROR 10, ERROR 11 as the real node produces them.
import { describe, expect, it } from "vitest";
import {
  CANCEL, QUERY, TX_START, beginOut, err, need, opOf, opsOf, same, sample, secs, sends, stateFrame, states, txState,
} from "./transferFake";
import type { TransferEffect } from "./types";

type S = Awaited<ReturnType<typeof beginOut>>;

/** n seconds in which every QUERY is answered with STATE naming our number. Returns the frames the app sent. */
async function alive(s: S, n: number): Promise<Uint8Array[]> {
  const all: Uint8Array[] = [];
  for (let i = 0; i < n; i += 1) {
    const frames = sends(await secs(s, 1));
    all.push(...frames);
    if (frames.some((f) => opOf(f) === QUERY)) await s.tr.onFrame(stateFrame({ txXid: s.xid }));
  }
  return all;
}
const count = (frames: Uint8Array[], op: number): number => frames.filter((f) => opOf(f) === op).length;

describe("silence in a running transfer", () => {
  it("QUERY 30 s after TX_START, then one per 30 s at most; TX_START is not repeated", async () => {
    const s = await beginOut();
    expect(await secs(s, 29)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
    expect(await secs(s, 29)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
    expect(s.tr.active()[0].state).toBe("waiting");
  });

  it("STATE with our number: the node has it, no time limit (one hour), only QUERY goes out", async () => {
    const s = await beginOut();
    const frames = await alive(s, 3600);
    expect(count(frames, QUERY)).toBe(120);
    expect(frames).toHaveLength(120);
    expect(s.tr.active()[0]).toMatchObject({ state: "waiting", reason: 0 });
  });

  it("after a sign of life the silence limit is 120 s; unanswered QUERY comes again after 30 s", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    expect(await secs(s, 119)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
    expect(await secs(s, 29)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });

  it("STATE with our number and TX_STATE reset the timer", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    await secs(s, 100);
    await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    expect(await secs(s, 119)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
    await s.tr.onFrame(txState(s.xid, 2, 0, 1));
    expect(await secs(s, 119)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });

  it("no answer to QUERY for 10 minutes: CANCEL and failed with reason 6", async () => {
    const s = await beginOut();
    const e = await secs(s, 600);
    expect(count(sends(e), QUERY)).toBe(19);
    expect(opsOf(e).filter((o) => o === CANCEL)).toHaveLength(1);
    expect(states(e)).toEqual(["failed/6"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("the clock going back counts the silence again from there", async () => {
    const s = await beginOut();
    s.clock.t -= 3_600_000;
    expect(await secs(s, 1)).toEqual([]); // the first tick sees the new time
    expect(await secs(s, 29)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });
});

describe("ERROR 2 on TX_START", () => {
  it("shows waiting/2 and asks with QUERY; STATE with our number clears the waiting state, no TX_START", async () => {
    const s = await beginOut();
    const e = await s.tr.onFrame(err(TX_START, s.xid, 2));
    expect([states(e), opsOf(e)]).toEqual([["waiting/2"], [QUERY]]);
    const e2 = await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    expect([states(e2), sends(e2)]).toEqual([["waiting/0"], []]);
    expect(s.tr.active()[0]).toMatchObject({ state: "waiting", reason: 0 });
    expect(await secs(s, 29)).toEqual([]); // the busy cadence (10 s) is over
  });

  it("a cleared waiting state is not 'never taken': cancel() still sends CANCEL", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    const e = await s.tr.cancel(0, s.xid);
    expect([opsOf(e), states(e)]).toEqual([[CANCEL], ["cancelled/7"]]);
  });

  it("while waiting: QUERY every 10 s; TX_START only when STATE says the node runs nothing", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    expect(await s.tr.onFrame(stateFrame({ txXid: 777 }))).toEqual([]); // another transfer: wait
    expect(await secs(s, 9)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
    expect(await s.tr.onFrame(stateFrame({ txXid: 777 }))).toEqual([]);
    expect(opsOf(await secs(s, 10))).toEqual([QUERY]);
    expect(opsOf(await s.tr.onFrame(stateFrame({ txXid: 0 })))).toEqual([TX_START]);
    expect(await s.tr.onFrame(err(TX_START, s.xid, 2))).toEqual([]); // the repeat is answered too
    expect(s.tr.active()[0]).toMatchObject({ state: "waiting", reason: 2 });
  });

  it("giving up after 10 minutes: CANCEL and failed/2", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    const before = await secs(s, 599);
    expect(opsOf(before).filter((o) => o === CANCEL)).toHaveLength(0);
    expect(s.tr.active()).toHaveLength(1);
    const last = await secs(s, 1);
    expect([opsOf(last).filter((o) => o === CANCEL).length, states(last)]).toEqual([1, ["failed/2"]]);
  });

  it("cancel() sends CANCEL also while waiting", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    await secs(s, 25);
    expect(s.tr.active()[0].state).toBe("waiting");
    const e = await s.tr.cancel(0, s.xid);
    expect([opsOf(e), sends(e)[0][5], states(e)]).toEqual([[CANCEL], 0, ["cancelled/7"]]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("a late ERROR 2 after the node asked for blocks is ignored", async () => {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 1));
    expect(await s.tr.onFrame(err(TX_START, s.xid, 2))).toEqual([]);
    expect(s.tr.active()[0].state).toBe("in_progress");
  });

  it.each([
    ["TX_NEED", (x: number) => need(x, 0, 1), "in_progress/0"],
    ["TX_STATE", (x: number) => txState(x, 1), "accepted/0"],
  ])("%s clears the waiting state: no more busy cadence, no give-up after 10 minutes", async (_n, frame, shown) => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    expect(states(await s.tr.onFrame(frame(s.xid)))).toContain(shown);
    const frames = await alive(s, 700);
    expect(count(frames, TX_START) + count(frames, CANCEL)).toBe(0);
    expect(s.tr.active()[0].reason).toBe(0);
  });

  it("the clock going back counts the waiting from there", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    s.clock.t -= 3_600_000;
    expect(await secs(s, 1)).toEqual([]);
    expect(await secs(s, 9)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([QUERY]);
  });
});

describe("ERROR 11 and STATE 0 while ours runs", () => {
  /** A transfer the node asked blocks of, 40 s ago (more than 30 s since TX_START). */
  async function running(): Promise<S> {
    const s = await beginOut();
    await s.tr.onFrame(need(s.xid, 0, 3));
    await secs(s, 40);
    return s;
  }

  it("several open blocks give several ERROR 11: one TX_START after 5 s", async () => {
    const s = await running();
    for (let i = 0; i < 3; i += 1) expect(await s.tr.onFrame(err(0x04, s.xid, 11))).toEqual([]);
    expect(await secs(s, 4)).toEqual([]);
    const e = await secs(s, 1);
    expect([opsOf(e), states(e)]).toEqual([[TX_START], ["waiting/0"]]);
    expect(await s.tr.onFrame(err(0x04, s.xid, 11))).toEqual([]); // old blocks, answered late
    expect(await secs(s, 20)).toEqual([]);
  });

  it("an overtaken final TX_STATE within 5 s: no TX_START at all", async () => {
    const s = await running();
    await s.tr.onFrame(err(0x04, s.xid, 11));
    await s.tr.onFrame(stateFrame({ txXid: 0 }));
    await secs(s, 3);
    expect(states(await s.tr.onFrame(txState(s.xid, 3, 0, 3)))).toEqual(["done/0"]);
    expect(await secs(s, 30)).toEqual([]);
  });

  it("STATE with 0: wait 5 s, then one TX_START; another STATE 0 in the same incident adds none", async () => {
    const s = await running();
    await s.tr.onFrame(stateFrame({ txXid: 0 }));
    await s.tr.onFrame(stateFrame({ txXid: 0 }));
    expect(await secs(s, 4)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([TX_START]);
    await s.tr.onFrame(stateFrame({ txXid: 0 }));
    expect(opsOf(await secs(s, 10)).filter((o) => o === TX_START)).toEqual([]);
  });

  it("STATE with another number counts like 0; STATE with ours is no incident", async () => {
    const s = await running();
    await s.tr.onFrame(stateFrame({ txXid: s.xid }));
    expect(await secs(s, 10)).toEqual([]);
    await s.tr.onFrame(stateFrame({ txXid: 4000 }));
    expect(opsOf(await secs(s, 5))).toEqual([TX_START]);
  });

  it.each([
    ["TX_NEED", (x: number) => need(x, 0, 1)],
    ["TX_STATE", (x: number) => txState(x, 2, 0, 1)],
  ])("%s within the 5 s clears the incident", async (_n, frame) => {
    const s = await running();
    await s.tr.onFrame(err(0x04, s.xid, 11));
    await s.tr.onFrame(frame(s.xid));
    expect(opsOf(await secs(s, 10)).filter((o) => o === TX_START)).toEqual([]);
  });

  it("the clock going back counts the 5 s from there", async () => {
    const s = await running();
    await s.tr.onFrame(err(0x04, s.xid, 11));
    s.clock.t -= 3_600_000;
    expect(await secs(s, 1)).toEqual([]);
    expect(await secs(s, 4)).toEqual([]);
    expect(opsOf(await secs(s, 1))).toEqual([TX_START]);
  });
});

describe("ERROR 10 on TX_START", () => {
  /** The node accepted the transfer, then an incident made the app send TX_START a second time. */
  async function second() {
    const s = await beginOut();
    const first = sends(s.first)[0];
    await s.tr.onFrame(need(s.xid, 0, 3));
    await secs(s, 40);
    await s.tr.onFrame(err(0x04, s.xid, 11));
    expect(opsOf(await secs(s, 5))).toEqual([TX_START]);
    return { s, first };
  }

  it("on the very first TX_START it is a bad frame: failed/10", async () => {
    const s = await beginOut();
    expect(states(await s.tr.onFrame(err(TX_START, s.xid, 10)))).toEqual(["failed/10"]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("after a transfer that was accepted before: waiting, one TX_START 10 minutes after the one the node took, then failed/6", async () => {
    const { s, first } = await second();
    const e = await s.tr.onFrame(err(TX_START, s.xid, 10));
    expect([sends(e), states(e)]).toEqual([[], ["waiting/0"]]);
    expect(await s.tr.onFrame(err(TX_START, s.xid, 10))).toEqual([]); // a repeated answer changes nothing
    expect(await secs(s, 569)).toEqual([]); // 615 s after the first start, minus the 45 s gone
    const e2 = await secs(s, 1);
    expect(sends(e2)).toHaveLength(1);
    expect(same(sends(e2)[0], first)).toBe(true);
    expect(s.tr.active()[0].state).toBe("waiting");
    const e3 = await s.tr.onFrame(err(TX_START, s.xid, 10));
    expect([sends(e3), states(e3)]).toEqual([[], ["failed/6"]]);
    expect(s.tr.active()).toHaveLength(0);
  });

  it("while waiting it can be cancelled with CANCEL", async () => {
    const { s } = await second();
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    await secs(s, 100);
    const e = await s.tr.cancel(0, s.xid);
    expect([opsOf(e), states(e)]).toEqual([[CANCEL], ["cancelled/7"]]);
  });

  it("the receiver answering after all (TX_STATE) ends the wait and no TX_START follows", async () => {
    const { s } = await second();
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    await secs(s, 100);
    expect(states(await s.tr.onFrame(txState(s.xid, 3, 0, 3)))).toEqual(["done/0"]);
    expect(await secs(s, 600)).toEqual([]);
  });

  it("a TX_START that is taken after the wait is a new start: a later ERROR 10 waits again", async () => {
    const { s } = await second();
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    expect(opsOf(await secs(s, 570))).toEqual([TX_START]); // the one at the 10 minute mark
    await s.tr.onFrame(need(s.xid, 0, 1));
    await secs(s, 40);
    await s.tr.onFrame(err(0x04, s.xid, 11));
    expect(opsOf(await secs(s, 5))).toEqual([TX_START]);
    expect(states(await s.tr.onFrame(err(TX_START, s.xid, 10)))).toEqual(["waiting/0"]);
    expect(await secs(s, 569)).toEqual([]); // counted from the start that was taken, not from the first one
    expect(opsOf(await secs(s, 1))).toEqual([TX_START]);
  });

  it.each([
    ["TX_NEED", (x: number) => need(x, 0, 1)],
    ["TX_STATE", (x: number) => txState(x, 2, 0, 1)],
  ])("%s ends the wait: the node has it, no TX_START at the 10 minute mark", async (_n, frame) => {
    const { s } = await second();
    await s.tr.onFrame(err(TX_START, s.xid, 10));
    await s.tr.onFrame(frame(s.xid));
    expect(s.tr.active()[0].state).toBe("in_progress");
    const frames = await alive(s, 700);
    expect(count(frames, TX_START)).toBe(0);
  });
});

describe("data of the caller", () => {
  it("is copied: changing it after start() does not change the blocks", async () => {
    const data = sample(120);
    const s = await beginOut({ data });
    data.fill(0);
    const e = await s.tr.onFrame(need(s.xid, 0, 3));
    expect(same(sends(e)[1].slice(6), sample(120).slice(50, 100))).toBe(true);
  });
});

describe("effects stay plain", () => {
  it("every effect is a send or a progress", async () => {
    const s = await beginOut();
    const e: TransferEffect[] = await s.tr.onFrame(need(s.xid, 0, 3));
    expect(e.every((x) => x.type === "send" || x.type === "progress")).toBe(true);
  });
});

describe("TX_START late in the busy time", () => {
  it("gets its own 10 minutes, and the time without a link does not count", async () => {
    const s = await beginOut();
    await s.tr.onFrame(err(TX_START, s.xid, 2));
    await secs(s, 595);
    expect(opsOf(await s.tr.onFrame(stateFrame({ txXid: 0 })))).toEqual([TX_START]);
    expect(opsOf(await secs(s, 30))).not.toContain(CANCEL);
    expect(s.tr.active()).toHaveLength(1);
  });
});
