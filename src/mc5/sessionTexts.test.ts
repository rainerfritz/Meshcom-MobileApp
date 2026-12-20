// Texts in the send queue: copies that wait are dropped when their text is removed, settled or sent again; an emergency
// text goes before TX_DATA; a link that comes back repeats the open text; settled texts are forgotten after three days.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adv, flush, kit, nodeBytes, objParams, opOf, stateBytes, textParams, up, xidOf } from "./sessionKit";
import type { Kit } from "./sessionKit";
import { KEEP_MS, SWEEP_MS, TextPipe } from "./sessionSend";
import { TextSender } from "./textSender";
import type { TextEntry } from "./types";
import { gate } from "./transferFake";

const SEND_TEXT = 0x02;
const TX_DATA = 0x04;
const OTHER = Uint8Array.from([5, 0x4d, 8, 0, 0]); // a frame that is no text (a proof)
const texts = (k: Kit): Uint8Array[] => k.sent.filter((f) => opOf(f) === SEND_TEXT);
const pieceOf = (f: Uint8Array): number => (f[13] as number) >> 1;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("copies of a text in the queue", () => {
  it("a text that the user removes while its copies wait is never sent", async () => {
    const k = kit();
    await up(k);
    const hold = gate();
    k.net.delay = hold.promise;
    k.s.sendFrame(OTHER); // in flight, the lane is busy
    const e = await k.s.sendText(textParams("hello"));
    await adv(6_000); // a second copy waits as well
    await k.s.removeText(e.id);
    k.net.delay = null;
    hold.open();
    await adv(30_000);
    expect(texts(k)).toHaveLength(0);
  });

  it("a text that is settled and sent again: the old reference is not seen again, the new one once", async () => {
    const k = kit();
    await up(k);
    const hold = gate();
    k.net.delay = hold.promise;
    k.s.sendFrame(OTHER);
    const e = await k.s.sendText(textParams("hello"));
    await adv(16_000); // copies at 0, 5 and 10 s; at 15 s the text is "not_confirmed"
    expect(k.texts.at(-1)?.state).toBe("not_confirmed");
    const old = e.ref;
    await k.s.retryText(e.id);
    await flush();
    const fresh = k.texts.at(-1)?.ref as number;
    expect(fresh).not.toBe(old);
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    const refs = texts(k).map(xidOf);
    expect(refs.filter((r) => r === old).length).toBeLessThanOrEqual(1); // only the one that was in flight
    expect(refs.filter((r) => r === fresh)).toHaveLength(1);
  });

  it("a text that is settled by SENT while copies wait is not sent again", async () => {
    const k = kit();
    await up(k);
    const hold = gate();
    k.net.delay = hold.promise;
    k.s.sendFrame(OTHER);
    const e = await k.s.sendText(textParams("hello"));
    await adv(6_000); // a second copy waits
    k.s.onFrame(nodeBytes({ op: "sent", ref: e.ref, result: 0, parts: 1, msgId: 5 }));
    await flush();
    expect(k.texts.at(-1)?.state).toBe("sent");
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    expect(texts(k)).toHaveLength(0);
  });

  it("a text that is half written is not completed: the repeat starts with piece 0", async () => {
    const k = kit();
    await up(k, { textMax: 600 });
    const first = gate();
    k.net.delay = first.promise;
    await k.s.sendText(textParams("a".repeat(500)));
    const second = gate();
    first.open();
    k.net.delay = second.promise; // piece 0 goes, piece 1 is in flight, piece 2 waits
    await flush();
    await adv(6_000); // the node did not answer: the text is pushed again
    k.net.delay = null;
    second.open();
    await adv(1_000);
    expect(texts(k).map(pieceOf)).toEqual([0, 1, 0, 1, 2]);
  });
});

describe("the limit of the node", () => {
  it("a text of an earlier run is sent again within the limit that STATE named", async () => {
    const k = kit();
    k.db.loaded = [{ id: 1, ref: 3, state: "not_confirmed", reason: "no_answer", dst: "DL1ABC", text: "b".repeat(500), priority: 0,
      sign: false, at: Date.now() - 1000, msgId: null }];
    await up(k, { textMax: 600 });
    await k.s.retryText(1);
    await flush();
    expect(texts(k)).toHaveLength(3);
  });
});

describe("an emergency text", () => {
  it("goes before TX_DATA that waits; TX_DATA that waits twice is sent once", async () => {
    const k = kit();
    await up(k);
    const { xid } = await k.s.startObject(objParams());
    await flush();
    const hold = gate();
    k.net.delay = hold.promise;
    const from = k.sent.length;
    k.s.sendFrame(OTHER);
    for (let i = 0; i < 4; i += 1) k.s.onFrame(nodeBytes({ op: "txNeed", xid, index: 0, count: 3 }));
    await flush();
    await k.s.sendText(textParams("MAYDAY", 2));
    k.net.delay = null;
    hold.open();
    await adv(1_000);
    const after = k.sent.slice(from);
    const ops = after.map(opOf);
    expect(ops.indexOf(SEND_TEXT)).toBeGreaterThan(-1);
    expect(ops.indexOf(SEND_TEXT)).toBeLessThan(ops.indexOf(TX_DATA)); // the emergency text first
    const blocks = after.filter((f) => opOf(f) === TX_DATA).map((f) => f[5]);
    expect(blocks.filter((i) => i === 1)).toHaveLength(1);
    expect(blocks.filter((i) => i === 2)).toHaveLength(1);
  });
});

describe("the link comes back", () => {
  it("the open text is sent again with the first STATE", async () => {
    const k = kit();
    await up(k);
    await k.s.sendText(textParams("hello"));
    await flush();
    expect(texts(k)).toHaveLength(1);
    k.s.connected(false);
    k.s.connected(true);
    await flush();
    k.s.onFrame(stateBytes());
    await adv(1_000);
    expect(texts(k)).toHaveLength(2);
  });
});

describe("settled texts are forgotten", () => {
  const DAY = 86_400_000;
  const entry = (id: number, state: TextEntry["state"], at: number): TextEntry =>
    ({ id, ref: id, state, reason: null, dst: "DL1ABC", text: `t${id}`, priority: 0, sign: false, at, msgId: null });

  function pipeOf(list: TextEntry[]) {
    const sender = new TextSender({ now: () => Date.now(), firstRef: 100 });
    const pipe = new TextPipe({
      sender, store: { save: async () => undefined, load: async () => list, remove: async () => undefined },
      events: { text: () => undefined }, hooks: {}, log: () => undefined, push: () => undefined, dropRef: () => undefined, now: () => Date.now(),
    });
    const kept = (): number[] => sender.entries().map((e) => e.id);
    const maps = (): number[] => {
      const m = pipe as unknown as { shown: Map<number, string>; saved: Map<number, string> };
      return [m.shown.size, m.saved.size];
    };
    return { sender, pipe, kept, maps };
  }

  it("a settled text older than three days goes from the sender and from the maps; waiting and fresh ones stay", async () => {
    const now = Date.now();
    const r = pipeOf([entry(1, "sent", now - KEEP_MS - 1000), entry(2, "not_sent", now - KEEP_MS - 1000), entry(3, "sent", now - DAY),
      entry(4, "waiting", now - 5 * DAY)]);
    await r.pipe.load();
    expect(r.kept()).toEqual([1, 2, 3, 4]); // 4 is "not_confirmed" after the load: settled as well
    r.pipe.tick();
    expect(r.kept()).toEqual([3]);
    expect(r.maps()).toEqual([1, 1]);
  });

  it("at most once an hour", async () => {
    const now = Date.now();
    const r = pipeOf([]);
    await r.pipe.load();
    r.pipe.tick(); // the sweep runs
    r.sender.restore([entry(7, "sent", now - 4 * DAY)]);
    vi.setSystemTime(now + SWEEP_MS - 1000);
    r.pipe.tick();
    expect(r.kept()).toEqual([7]);
    vi.setSystemTime(now + SWEEP_MS);
    r.pipe.tick();
    expect(r.kept()).toEqual([]);
  });
});
