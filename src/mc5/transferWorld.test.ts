// Whole transfers: the app against a node that behaves as the firmware does (transferNode.ts), on a good and a bad link.
import { describe, expect, it } from "vitest";
import { Kind } from "./types";
import { MemXids, offerFrame, rig, same, sample, sha256, stateFrame } from "./transferFake";
import { Chaos, World } from "./transferNode";

describe("outgoing transfers against the node", () => {
  const data = sample(2000);
  const setup = async (w: World, xids?: MemXids): Promise<number> => {
    if (xids) w.r = rig({ xids });
    await w.apply(await w.r.tr.onFrame(stateFrame({ blockLength: 50 })));
    const res = await w.r.tr.start({ dest: "DL1ABC", kind: Kind.image, format: 1, name: "p.jpg", data });
    await w.apply(res.effects);
    return res.xid;
  };
  const finished = (w: World): boolean => w.node.got !== null && w.r.tr.active().length === 0;
  const check = (w: World): void => {
    expect(same(w.node.got, data)).toBe(true);
    expect(w.shown.at(-1)).toBe("0:done/0");
  };

  it("clean link: the node is silent for 45 s, the app asks with QUERY, TX_START goes out once", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => finished(w));
    check(w);
    expect(w.node.txStarts).toBe(1);
    expect(w.node.queries).toBeGreaterThanOrEqual(1);
  });

  it("a receiver that needs 400 s to answer: no TX_START again, no failure, no CANCEL", async () => {
    const w = new World();
    w.node.startDelay = 400;
    await setup(w);
    await w.run(() => finished(w));
    check(w);
    expect(w.node.txStarts).toBe(1);
    expect(w.node.queries).toBeGreaterThanOrEqual(12);
    expect(w.node.cancels).toEqual([]);
    expect(w.shown.filter((s) => s.startsWith("0:failed"))).toEqual([]);
  });

  it("lost, repeated and reordered frames in both directions", async () => {
    const w = new World();
    w.toApp = new Chaos(5, 4, true);
    w.toNode = new Chaos(3, 4, true);
    await setup(w);
    await w.run(() => finished(w));
    check(w);
  });

  it("link drop of 15 s in the middle: the node still has the transfer", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 12);
    await w.drop(15);
    await w.run(() => finished(w));
    check(w);
    expect(w.node.txStarts).toBe(1);
  });

  it("link drop of 40 s: the node gave up after 8 asks; ERROR 10 for the used number, one TX_START after 10 minutes", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 12);
    await w.drop(40);
    expect(w.node.tx).toBeNull();
    await w.run(() => finished(w));
    check(w);
    expect(w.shown).toContain("0:waiting/0");
    expect(w.node.txStarts).toBe(3); // first, the one after STATE 0 (ERROR 10), the one at the 10 minute mark
  });

  it("node rebooted: listen mode 4 ends the transfer with reason 9", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 12);
    w.node.reboot();
    await w.drop(30);
    await w.run(() => w.r.tr.active().length === 0);
    expect(w.shown.at(-1)).toBe("0:failed/9");
  });

  it("node rebooted and set to listen mode 5 again before the app saw mode 4: TX_START with the same number is taken", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 12);
    w.node.reboot();
    w.node.mode = 5;
    await w.drop(30);
    await w.run(() => finished(w));
    check(w);
    expect(w.node.txStarts).toBe(2);
  });

  it("node busy with another app's transfer at first: ERROR 2, QUERY every 10 s, TX_START when it is over", async () => {
    const w = new World();
    w.node.busySteps = 25;
    await setup(w);
    await w.run(() => finished(w));
    check(w);
    expect(w.shown).toContain("0:waiting/2");
    expect(w.node.txStarts).toBe(2);
  });

  it("app restarted while the node holds our old transfer: it is cancelled, the new one starts after it", async () => {
    const w = new World();
    const old = await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 4);
    w.pending.length = 0;
    w.node.out.length = 0;
    const xid = await setup(w, w.r.xids);
    expect(xid).not.toBe(old);
    w.node.hello();
    await w.run(() => finished(w));
    check(w);
    expect(w.node.cancels).toContain(old);
    expect(w.node.cancels.filter((x) => x === old)).toHaveLength(1);
  });

  it("digest wrong at the node ends it failed with reason 5", async () => {
    const w = new World();
    await setup(w);
    await w.run(() => (w.node.tx?.blocks.size ?? 0) >= 1);
    expect(w.node.tx?.digest).toBeTruthy();
    w.node.tx = w.node.tx && { ...w.node.tx, digest: "00" };
    await w.run(() => w.r.tr.active().length === 0);
    expect(w.shown.at(-1)).toBe("0:failed/5");
  });
});

describe("incoming transfers against the node", () => {
  const big = sample(2000, 3);
  const finished = (w: World): boolean => w.node.rxResult !== null && w.r.tr.active().length === 0;
  const check = (w: World): void => {
    expect(w.node.rxResult).toBe(0);
    expect(w.r.store.done).toHaveLength(1);
    expect(same(w.r.store.done[0].data, big)).toBe(true);
    expect(w.stored).toHaveLength(1);
    expect(w.shown.at(-1)).toBe("1:done/0");
  };
  const backwards = (n: number): number[] => Array.from({ length: n }, (_, i) => n - 1 - i);
  const shuffled = (n: number): number[] => Array.from({ length: n }, (_, i) => (i * 7) % n).filter((v, i, a) => a.indexOf(v) === i);

  it("clean link", async () => {
    const w = new World();
    w.node.offer(55, big);
    await w.run(() => finished(w));
    check(w);
  });

  it("lost, repeated and reordered frames in both directions: RX_DONE is repeated until the node has it", async () => {
    const w = new World();
    w.toApp = new Chaos(4, 3, true);
    w.toNode = new Chaos(3, 5, true);
    w.node.offer(55, big, backwards);
    await w.run(() => finished(w));
    check(w);
  });

  it("link drop in the middle: the offer comes again, RX_HAVE tells what is there", async () => {
    const w = new World();
    w.node.offer(55, big, shuffled);
    await w.run(() => w.r.store.puts >= 15);
    await w.drop(20);
    const before = w.r.store.puts;
    await w.run(() => finished(w));
    check(w);
    expect(w.r.store.puts - before).toBeLessThan(40 - 15 + 8); // no block is stored twice
  });

  it("app restart in the middle: a new Transfers on the same store resumes from the map", async () => {
    const w = new World();
    w.node.offer(55, big);
    await w.run(() => w.r.store.puts >= 10);
    const store = w.r.store;
    w.r = rig();
    w.r.store.objects = store.objects;
    w.r.store.done = store.done;
    w.pending.length = 0;
    w.node.out.length = 0;
    w.node.hello();
    await w.run(() => finished(w));
    expect(w.node.rxResult).toBe(0);
    expect(same(w.r.store.done[0].data, big)).toBe(true);
    expect(w.r.store.puts).toBeLessThan(40 - 10 + 8);
  });

  it("the sender's object is wrong: the node hears RX_DONE 1", async () => {
    const w = new World();
    w.node.offer(55, big);
    const fake = w.node.rx;
    if (fake) fake.data = sample(2000, 99); // blocks of another object than the digest says
    w.node.out.length = 0;
    w.node.out.push(offerFrame({ xid: 55, size: 2000, blockLength: 50, digest: sha256(big).slice(0, 8) }));
    await w.run(() => w.node.rxResult !== null);
    expect(w.node.rxResult).toBe(1);
    expect(w.shown.at(-1)).toBe("1:failed/5");
  });
});
