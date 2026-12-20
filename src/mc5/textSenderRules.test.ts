// Outgoing texts, rules after the review: the repeat window on every path, text limit, ids, clock set back, node change,
// too late, a retry that waits, nothing on a dead link. Fake time only.
import { describe, expect, it } from "vitest";
import { REPEAT_WINDOW_MS, TextError, TextSender, WAITING_MAX } from "./textSender";
import type { TextEffect, TextErrorReason } from "./textSender";
import type { NodeFrame, TextEntry } from "./types";

const sentFrame = (ref: number, msgId = 0x1000, result = 0): NodeFrame => ({ op: "sent", ref, result, parts: 1, msgId });
const errFrame = (ref: number, reason: number): NodeFrame => ({ op: "error", operation: 0x02, ref, reason });
const frames = (e: TextEffect[]): Uint8Array[] => e.flatMap((x) => (x.type === "send" ? [x.frame] : []));
const refOf = (f: Uint8Array): number => (f[3] as number) | ((f[4] as number) << 8);
const refuses = (fn: () => unknown): TextErrorReason | null => {
  try { fn(); } catch (e) { if (e instanceof TextError) return e.reason; throw e; }
  return null;
};

class Rig {
  t = 1_000_000;
  s = new TextSender({ now: () => this.t, firstRef: 1 });
  run(seconds: number): TextEffect[] {
    const all: TextEffect[] = [];
    for (let i = 0; i < seconds; i += 1) {
      this.t += 1000;
      all.push(...this.s.tick());
    }
    return all;
  }
  add(text = "hello") {
    return this.s.send({ text, dst: "DL1ABC-1", priority: 0, sign: false }, { textMax: 200 });
  }
  state(i = 0): string | undefined { return this.s.entries()[i]?.state; }
}

const old = (id: number, ref: number, at: number, state: TextEntry["state"] = "sent", text = "old"): TextEntry =>
  ({ id, ref, state, reason: null, dst: "*", text, priority: 0, sign: false, at, msgId: null });

describe("window on every repeat path (item 1)", () => {
  it("late ERROR 2, then a long sleep: the repeat after the wait is not made, not_confirmed", () => {
    const r = new Rig();
    const a = r.add();
    r.run(6); // second send at 5 s: unanswered
    r.s.onFrame(errFrame(a.entry.ref, 2));
    r.t += 180_000;
    expect(frames(r.s.tick())).toEqual([]);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "no_answer" });
  });

  it("the same without link: nothing goes after linkUp and tick", () => {
    const r = new Rig();
    const a = r.add();
    r.run(6);
    r.s.onFrame(errFrame(a.entry.ref, 2));
    r.s.linkLost();
    r.t += 180_000;
    expect(frames(r.s.linkUp())).toEqual([]);
    expect(frames(r.s.tick())).toEqual([]);
    expect(r.state()).toBe("not_confirmed");
  });

  it("ERROR 10 after the window, with an unanswered send before: not_confirmed with the number", () => {
    const r = new Rig();
    const a = r.add();
    r.run(5);
    r.t += 60_000;
    expect(frames(r.s.onFrame(errFrame(a.entry.ref, 10)))).toEqual([]);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "10" });
  });

  it("every send refused by an ERROR: a repeat after the window takes a new reference", () => {
    const r = new Rig();
    const a = r.add();
    r.run(1);
    r.s.onFrame(errFrame(a.entry.ref, 2));
    r.t += 120_000;
    const out = frames(r.s.tick());
    expect(out).toHaveLength(1);
    expect(refOf(out[0] as Uint8Array)).not.toBe(a.entry.ref);
    expect(r.s.entries()[0]).toMatchObject({ state: "waiting", ref: refOf(out[0] as Uint8Array) });
  });

  it("the window counts from the first send, not from the last", () => {
    const r = new Rig();
    const a = r.add();
    r.run(5); // second send at 5 s
    r.t += 44_000;
    r.s.onFrame(errFrame(a.entry.ref, 2)); // wall 49 s: only 44 s after the last send
    expect(frames(r.run(10))).toEqual([]);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed" });
  });
});

describe("window in linkUp() (item 7)", () => {
  it("is 50 s, and exactly 50 s still repeats", () => {
    expect(REPEAT_WINDOW_MS).toBe(50_000);
    const edge = new Rig();
    edge.add();
    edge.s.linkLost();
    edge.t += 50_000;
    expect(frames(edge.s.linkUp())).toHaveLength(1);
    const over = new Rig();
    over.add();
    over.s.linkLost();
    over.t += 50_001;
    expect(frames(over.s.linkUp())).toEqual([]);
    expect(over.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "link_lost" });
  });

  it("three sends are the limit also there", () => {
    const r = new Rig();
    r.add();
    r.run(10); // sends at 0, 5, 10
    r.s.linkLost();
    expect(frames(r.s.linkUp())).toEqual([]);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "link_lost" });
  });

  it("linkUp() while the link is up does nothing", () => {
    const r = new Rig();
    r.add();
    expect(r.s.linkUp()).toEqual([]);
    expect(r.run(4)).toEqual([]);
  });
});

describe("clock set back (item 3)", () => {
  it("does not extend the window: 1 h back, then 10 min asleep", () => {
    const r = new Rig();
    r.add();
    r.run(5);
    r.t -= 3_600_000;
    r.s.tick();
    r.t += 600_000;
    expect(frames(r.s.tick())).toEqual([]);
    expect(r.state()).toBe("not_confirmed");
  });

  it("also when no call came between the set back and the sleep", () => {
    const r = new Rig();
    r.add();
    r.run(5);
    r.t -= 3_600_000;
    r.t += 600_000;
    expect(frames(r.s.tick())).toEqual([]);
    expect(r.state()).toBe("not_confirmed");
  });
});

describe("text limit (item 2)", () => {
  it("restore builds nothing; retry before the limit is known refuses a long text and changes nothing", () => {
    const r = new Rig();
    r.s.restore([old(7, 5, r.t - 5000, "not_confirmed", "x".repeat(300))]);
    const before = r.s.entries();
    expect(refuses(() => r.s.retry(7))).toBe("too_long");
    expect(r.s.entries()).toEqual(before);
    r.s.setTextMax(700);
    expect(frames(r.s.retry(7)).length).toBeGreaterThan(0);
    expect(r.state()).toBe("waiting");
  });

  it("a refused retry (empty text, bad destination) leaves the entry as it was", () => {
    const r = new Rig();
    r.s.restore([{ ...old(3, 5, r.t - 5000, "not_sent"), dst: "A:B" }]);
    const before = r.s.entries();
    expect(refuses(() => r.s.retry(3))).toBe("bad_dest");
    expect(r.s.entries()).toEqual(before);
  });
});

describe("node changed and too late (item 4)", () => {
  it("open text is not_confirmed, waiting ones are not_sent, reason node_changed; the queue is empty after", () => {
    const r = new Rig();
    r.add("a");
    r.add("b");
    r.add("c");
    const out = r.s.nodeChanged();
    expect(out.every((x) => x.type === "entry")).toBe(true);
    expect(r.s.entries().map((e) => [e.state, e.reason])).toEqual([
      ["not_confirmed", "node_changed"], ["not_sent", "node_changed"], ["not_sent", "node_changed"],
    ]);
    expect(r.run(30)).toEqual([]);
  });

  it("a text that waited 10 minutes with the link down is not_sent too_late, not sent when the link comes back", () => {
    const r = new Rig();
    r.s.linkLost();
    r.add("a");
    r.run(601);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_sent", reason: "too_late" });
    expect(frames(r.s.linkUp())).toEqual([]);
  });

  it("the same when the app slept: one linkUp() after 11 minutes", () => {
    const r = new Rig();
    r.s.linkLost();
    r.add("a");
    r.add("b");
    r.t += 660_000;
    expect(frames(r.s.linkUp())).toEqual([]);
    expect(r.s.entries().map((e) => e.reason)).toEqual(["too_late", "too_late"]);
  });

  it("9 minutes is still in time", () => {
    const r = new Rig();
    r.s.linkLost();
    r.add("a");
    r.t += 540_000;
    expect(frames(r.s.linkUp())).toHaveLength(1);
  });
});

describe("ids (item 5)", () => {
  it("send() before restore(): no id twice, nothing lost, later ids above all", () => {
    const r = new Rig();
    const a = r.add("new");
    r.s.restore([old(1, 11, r.t - 900_000), old(2, 12, r.t - 900_000), { ...old(a.entry.id, 13, r.t - 900_000), text: "other" }]);
    const ids = r.s.entries().map((e) => e.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(r.s.entries().map((e) => e.text).sort()).toEqual(["new", "old", "old", "other"]);
    expect(r.add("later").entry.id).toBeGreaterThan(Math.max(...ids));
  });

  it("ids come from the clock: safe integers, rising within a run and from one app start to the next", () => {
    const r = new Rig();
    const first = r.add("a").entry.id;
    const second = r.add("b").entry.id;
    expect(Number.isSafeInteger(first)).toBe(true);
    expect(second).toBeGreaterThan(first);
    r.t += 5;
    const next = new TextSender({ now: () => r.t, firstRef: 9 });
    expect(next.send({ text: "c", dst: "*", priority: 0, sign: false }, { textMax: 200 }).entry.id).toBeGreaterThan(second);
  });

  it("restoring the same entries twice does not duplicate them", () => {
    const r = new Rig();
    const list = [old(5, 11, r.t - 900_000)];
    r.s.restore(list);
    r.s.restore(list);
    expect(r.s.entries()).toHaveLength(1);
  });
});

describe("retry (item 6)", () => {
  const withOpen = (r: Rig) => {
    const a = r.add("a");
    r.run(15);
    expect(r.state()).toBe("not_confirmed");
    return a;
  };

  it("a full queue throws queue_full and leaves the entry alone", () => {
    const r = new Rig();
    const a = withOpen(r);
    r.add("open");
    for (let i = 0; i < WAITING_MAX; i += 1) r.add(`n${i}`);
    const before = r.s.entries();
    expect(refuses(() => r.s.retry(a.entry.id))).toBe("queue_full");
    expect(r.s.entries()).toEqual(before);
  });

  it("a late SENT for the old reference while the retry waits settles it as sent; nothing goes out later", () => {
    const r = new Rig();
    const a = withOpen(r);
    const b = r.add("b");
    expect(r.s.retry(a.entry.id).some((x) => x.type === "send")).toBe(false);
    const late = r.s.onFrame(sentFrame(a.entry.ref, 0x77));
    expect(late.find((x) => x.type === "sent")).toMatchObject({ msgId: 0x77 });
    expect(r.s.entries()[0]).toMatchObject({ state: "sent", msgId: 0x77 });
    expect(frames(r.s.onFrame(sentFrame(b.entry.ref)))).toEqual([]);
    expect(r.run(60)).toEqual([]);
  });

  it("the new reference is used when the retry goes out, and is not one of an open entry", () => {
    const r = new Rig();
    const a = withOpen(r);
    const b = r.add("b");
    r.s.retry(a.entry.id);
    const out = frames(r.s.onFrame(sentFrame(b.entry.ref)));
    expect(out).toHaveLength(1);
    expect(refOf(out[0] as Uint8Array)).not.toBe(a.entry.ref);
    expect(r.s.entries()[0]).toMatchObject({ state: "waiting", ref: refOf(out[0] as Uint8Array) });
  });

  it("a waiting retry that is too late or whose node changed goes back to what it was", () => {
    const r = new Rig();
    const a = withOpen(r);
    r.add("b");
    r.s.retry(a.entry.id);
    r.s.nodeChanged();
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "node_changed" });
  });
});

describe("nothing is sent while the link is down (item 7)", () => {
  it("SENT of the open text does not start the next one", () => {
    const r = new Rig();
    const a = r.add("a");
    const b = r.add("b");
    r.s.linkLost();
    expect(frames(r.s.onFrame(sentFrame(a.entry.ref)))).toEqual([]);
    expect(r.s.entries()[1]).toMatchObject({ id: b.entry.id, state: "waiting" });
    expect(refOf(frames(r.s.linkUp())[0] as Uint8Array)).toBe(b.entry.ref);
  });

  it("ERROR 10 and the ERROR 2 wait send nothing, retry() neither; all go after the link is back", () => {
    for (const reason of [10, 2]) {
      const r = new Rig();
      const a = r.add("a");
      r.s.linkLost();
      expect(frames(r.s.onFrame(errFrame(a.entry.ref, reason)))).toEqual([]);
      expect(frames(r.run(10))).toEqual([]);
      r.s.linkUp();
      expect(frames(r.run(6)).length).toBeGreaterThan(0);
    }
    const r = new Rig();
    const a = r.add("a");
    r.run(15);
    r.s.linkLost();
    expect(frames(r.s.retry(a.entry.id))).toEqual([]);
    expect(frames(r.run(5))).toEqual([]);
    expect(r.state()).toBe("waiting");
    expect(frames(r.s.linkUp())).toHaveLength(1);
  });
});

describe("references and late answers (item 7)", () => {
  it("the reference of an open entry is not used again, also when it is older than 60 s", () => {
    const r = new Rig();
    const s2 = new TextSender({ now: () => r.t, firstRef: 2 });
    s2.restore([old(1, 2, r.t - 600_000, "not_confirmed")]);
    expect(s2.send({ text: "a", dst: "*", priority: 0, sign: false }, { textMax: 200 }).entry.ref).toBe(3);
  });

  it("a SENT with an error result after not_confirmed changes nothing", () => {
    const r = new Rig();
    const a = r.add("a");
    r.run(15);
    expect(r.s.onFrame(sentFrame(a.entry.ref, 1, 3))).toEqual([]);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "no_answer" });
  });
});
