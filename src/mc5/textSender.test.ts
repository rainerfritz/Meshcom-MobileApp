// Outgoing texts: one at a time, repeats, ERROR reasons, references, sleep and link loss, with fake time.
import { describe, expect, it } from "vitest";
import { TextError, TextSender, WAITING_MAX } from "./textSender";
import type { TextEffect, TextErrorReason } from "./textSender";
import type { NodeFrame, Priority } from "./types";

const LIMITS = { textMax: 200 };
const sentFrame = (ref: number, msgId = 0x1000, parts = 1, result = 0): NodeFrame => ({ op: "sent", ref, result, parts, msgId });
const errFrame = (ref: number, reason: number, operation = 0x02): NodeFrame => ({ op: "error", operation, ref, reason });

class Rig {
  t = 1_000_000;
  s = new TextSender({ now: () => this.t, firstRef: 1 });
  /** Moves the wall clock in 1 s steps (an awake app) and ticks each step. */
  run(seconds: number): TextEffect[] {
    const all: TextEffect[] = [];
    for (let i = 0; i < seconds; i += 1) {
      this.t += 1000;
      all.push(...this.s.tick());
    }
    return all;
  }
  add(text = "hello", dst = "DL1ABC-1", priority: Priority = 0) {
    return this.s.send({ text, dst, priority, sign: false }, LIMITS);
  }
}
const frames = (e: TextEffect[]): Uint8Array[] => e.flatMap((x) => (x.type === "send" ? [x.frame] : []));
const refOf = (f: Uint8Array): number => (f[3] as number) | ((f[4] as number) << 8);
const states = (r: Rig): string[] => r.s.entries().map((e) => e.state);
const refuses = (fn: () => unknown): TextErrorReason | null => {
  try { fn(); } catch (e) { if (e instanceof TextError) return e.reason; throw e; }
  return null;
};

describe("queue", () => {
  it("one unanswered text at a time, the next ones wait in order", () => {
    const r = new Rig();
    const a = r.add("a");
    const b = r.add("b");
    const c = r.add("c");
    expect(frames(a.effects)).toHaveLength(1);
    expect(b.effects).toEqual([]);
    expect(c.effects).toEqual([]);
    const out = r.s.onFrame(sentFrame(a.entry.ref));
    expect(refOf(frames(out)[0] as Uint8Array)).toBe(b.entry.ref);
    expect(states(r)).toEqual(["sent", "waiting", "waiting"]);
    expect(refOf(frames(r.s.onFrame(sentFrame(b.entry.ref)))[0] as Uint8Array)).toBe(c.entry.ref);
  });

  it("at most 20 wait behind the open one, the 21st is queue_full", () => {
    const r = new Rig();
    r.add("first");
    for (let i = 0; i < WAITING_MAX; i += 1) r.add(`n${i}`);
    expect(refuses(() => r.add("one too many"))).toBe("queue_full");
  });

  it("remove of the open text lets the next one go", () => {
    const r = new Rig();
    const a = r.add("a");
    const b = r.add("b");
    expect(refOf(frames(r.s.remove(a.entry.id))[0] as Uint8Array)).toBe(b.entry.ref);
  });
});

describe("validation", () => {
  const cases: [string, () => unknown, TextErrorReason][] = [
    ["empty", () => new Rig().add(""), "empty"],
    ["command", () => new Rig().add("--info"), "command"],
    ["bad_dest empty", () => new Rig().add("x", ""), "bad_dest"],
    ["bad_dest 16 bytes", () => new Rig().add("x", "ABCDEFGHIJKLMNOP"), "bad_dest"],
    ["bad_dest with colon", () => new Rig().add("x", "A:B"), "bad_dest"],
  ];
  for (const [name, fn, reason] of cases) it(`${name} is refused as ${reason}`, () => expect(refuses(fn)).toBe(reason));

  it("exactly textMax bytes passes, one more is too_long (bytes, not characters)", () => {
    const r = new Rig();
    expect(refuses(() => r.s.send({ text: "a".repeat(200), dst: "*", priority: 0, sign: false }, LIMITS))).toBeNull();
    expect(refuses(() => r.s.send({ text: "a".repeat(201), dst: "*", priority: 0, sign: false }, LIMITS))).toBe("too_long");
    expect(refuses(() => r.s.send({ text: "\u00e4".repeat(101), dst: "*", priority: 0, sign: false }, LIMITS))).toBe("too_long");
  });

  it("a refused text leaves nothing behind", () => {
    const r = new Rig();
    refuses(() => r.add(""));
    expect(r.s.entries()).toEqual([]);
  });

  it("priority 1 and 2 go to a callsign, a group and * alike", () => {
    for (const dst of ["DL1ABC-1", "262", "*"]) {
      for (const priority of [1, 2] as const) {
        const f = frames(new Rig().add("x", dst, priority).effects)[0] as Uint8Array;
        expect(f[5]).toBe(priority);
      }
    }
  });

  it("a long text is cut also inside a character; the pieces carry on bits as link.ts numbers them", () => {
    const r = new Rig();
    const text = "\u00e4".repeat(250);
    const out = frames(r.s.send({ text, dst: "*", priority: 0, sign: true }, { textMax: 600 }).effects);
    expect(out.length).toBeGreaterThan(1);
    const pieceByte = (f: Uint8Array): number => f[7 + (f[6] as number)] as number;
    expect(out.map(pieceByte)).toEqual(out.map((_, i) => (i << 1) | (i < out.length - 1 ? 1 : 0)));
    const body = out.flatMap((f) => Array.from(f.subarray(8 + (f[6] as number), f[0])));
    expect(new TextDecoder().decode(Uint8Array.from(body))).toBe(text);
  });

  it("sign is only carried along", () => {
    const r = new Rig();
    expect(r.s.send({ text: "x", dst: "*", priority: 1, sign: true }, LIMITS).entry.sign).toBe(true);
  });
});

describe("no answer", () => {
  it("5 s of silence: all pieces again, same reference; 3 sends in all, then not_confirmed and the next one goes", () => {
    const r = new Rig();
    const a = r.add("a");
    const b = r.add("b");
    expect(r.run(4)).toEqual([]);
    const second = frames(r.run(1));
    expect(second).toEqual(frames(a.effects));
    expect(r.run(4)).toEqual([]);
    expect(frames(r.run(1))).toEqual(frames(a.effects));
    const out = r.run(5);
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "no_answer" });
    expect(refOf(frames(out)[0] as Uint8Array)).toBe(b.entry.ref);
  });

  it("a repeat of a long text sends every piece again, in order", () => {
    const r = new Rig();
    const a = r.s.send({ text: "x".repeat(400), dst: "*", priority: 2, sign: false }, { textMax: 600 });
    expect(frames(a.effects).length).toBeGreaterThan(1);
    expect(frames(r.run(5))).toEqual(frames(a.effects));
  });

  it("a late SENT for a text shown as not_confirmed turns it into sent", () => {
    const r = new Rig();
    const a = r.add("a");
    r.run(15);
    expect(states(r)).toEqual(["not_confirmed"]);
    const out = r.s.onFrame(sentFrame(a.entry.ref, 0x55));
    expect(out.find((x) => x.type === "sent")).toMatchObject({ msgId: 0x55, parts: 1 });
    expect(r.s.entries()[0]).toMatchObject({ state: "sent", reason: null, msgId: 0x55 });
  });

  it("SENT stops the repeats", () => {
    const r = new Rig();
    const a = r.add("a");
    r.s.onFrame(sentFrame(a.entry.ref));
    expect(r.run(30)).toEqual([]);
  });
});

describe("sleep and link loss", () => {
  it("after a sleep longer than the node remembers, no repeat by itself: not_confirmed", () => {
    const r = new Rig();
    const a = r.add("a");
    const b = r.add("b");
    r.t += 120_000; // the app slept: one tick
    const out = r.s.tick();
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "no_answer" });
    expect(refOf(frames(out)[0] as Uint8Array)).toBe(b.entry.ref);
    expect(frames(out)).toHaveLength(1);
    expect(a.entry.ref).not.toBe(b.entry.ref);
  });

  it("a sleep does not use up the timers of the next text at once", () => {
    const r = new Rig();
    r.add("a");
    const b = r.add("b");
    r.t += 120_000;
    r.s.tick(); // a ends, b goes out
    expect(r.run(4)).toEqual([]);
    expect(refOf(frames(r.run(1))[0] as Uint8Array)).toBe(b.entry.ref);
  });

  it("link down: nothing is sent, texts stay waiting, they go after linkUp", () => {
    const r = new Rig();
    r.s.linkLost();
    const a = r.add("a");
    const b = r.add("b");
    expect(a.effects).toEqual([]);
    expect(b.effects).toEqual([]);
    expect(r.run(30)).toEqual([]);
    expect(states(r)).toEqual(["waiting", "waiting"]);
    const up = r.s.linkUp();
    expect(frames(up)).toHaveLength(1);
    expect(refOf(frames(up)[0] as Uint8Array)).toBe(a.entry.ref);
  });

  it("short link loss with an unanswered text: it goes again, same reference", () => {
    const r = new Rig();
    const a = r.add("a");
    r.s.linkLost();
    r.run(3);
    expect(frames(r.s.linkUp())).toEqual(frames(a.effects));
  });

  it("long link loss with an unanswered text: not_confirmed, no repeat by itself, retry() takes a new reference", () => {
    const r = new Rig();
    const a = r.add("a");
    r.s.linkLost();
    r.run(61);
    expect(frames(r.s.linkUp())).toEqual([]);
    expect(states(r)).toEqual(["not_confirmed"]);
    const out = r.s.retry(a.entry.id);
    expect(refOf(frames(out)[0] as Uint8Array)).not.toBe(a.entry.ref);
    expect(r.s.entries()[0]).toMatchObject({ state: "waiting", reason: null, id: a.entry.id });
  });
});

describe("ERROR", () => {
  it("10: the whole text again at once, counts as one of the tries", () => {
    const r = new Rig();
    const a = r.s.send({ text: "x".repeat(400), dst: "*", priority: 0, sign: false }, { textMax: 600 });
    const again = r.s.onFrame(errFrame(a.entry.ref, 10));
    expect(frames(again)).toEqual(frames(a.effects));
    expect(frames(r.s.onFrame(errFrame(a.entry.ref, 10)))).toEqual(frames(a.effects));
    r.s.onFrame(errFrame(a.entry.ref, 10)); // third send refused: no more tries
    expect(r.s.entries()[0]).toMatchObject({ state: "not_sent", reason: "10" });
  });

  it("2 (busy): again after 5 s, counts too", () => {
    const r = new Rig();
    const a = r.add("a");
    expect(r.s.onFrame(errFrame(a.entry.ref, 2))).toEqual([]);
    expect(r.run(4)).toEqual([]);
    expect(frames(r.run(1))).toEqual(frames(a.effects));
    r.s.onFrame(errFrame(a.entry.ref, 2));
    r.run(5);
    r.s.onFrame(errFrame(a.entry.ref, 2));
    expect(r.s.entries()[0]).toMatchObject({ state: "not_sent", reason: "2" });
  });

  it("other reasons are not repeated: not_sent with the number as text, the next one goes", () => {
    for (const reason of [9, 12, 6, 200]) {
      const r = new Rig();
      const a = r.add("a");
      const b = r.add("b");
      const out = r.s.onFrame(errFrame(a.entry.ref, reason));
      expect(r.s.entries()[0]).toMatchObject({ state: "not_sent", reason: String(reason) });
      expect(refOf(frames(out)[0] as Uint8Array)).toBe(b.entry.ref);
    }
  });

  it("a refusal after an unanswered send is not_confirmed: the first send may be on air", () => {
    const r = new Rig();
    const a = r.add("a");
    r.run(5);
    r.s.onFrame(errFrame(a.entry.ref, 9));
    expect(r.s.entries()[0]).toMatchObject({ state: "not_confirmed", reason: "9" });
  });

  it("SENT with a result other than 0 is not_sent; other operations and unknown references are ignored", () => {
    const r = new Rig();
    const a = r.add("a");
    expect(r.s.onFrame(errFrame(a.entry.ref, 9, 0x08))).toEqual([]);
    expect(r.s.onFrame(errFrame(a.entry.ref + 1, 9))).toEqual([]);
    expect(r.s.onFrame(sentFrame(a.entry.ref + 1))).toEqual([]);
    r.s.onFrame(sentFrame(a.entry.ref, 0, 1, 3));
    expect(r.s.entries()[0]).toMatchObject({ state: "not_sent", reason: "3" });
  });
});

describe("references", () => {
  it("a new one for every message, 1 to 65535, wrapping", () => {
    const r = new Rig();
    r.s = new TextSender({ now: () => r.t, firstRef: 65535 });
    const a = r.add("a");
    r.s.onFrame(sentFrame(a.entry.ref));
    const b = r.add("b");
    expect([a.entry.ref, b.entry.ref]).toEqual([65535, 1]);
  });

  it("never one that is in use or was used in the last 60 s", () => {
    const r = new Rig();
    const old = { ...r.add("x").entry, state: "sent" as const };
    const mk = (id: number, ref: number, at: number) => ({ ...old, id, ref, at });
    const s2 = new TextSender({ now: () => r.t, firstRef: 2 });
    s2.restore([mk(1, 2, r.t - 10_000), mk(2, 3, r.t - 120_000), mk(3, 4, r.t - 59_000)]);
    expect(s2.send({ text: "a", dst: "*", priority: 0, sign: false }, LIMITS).entry.ref).toBe(3);
    r.t += 2_000; // 4 is now 61 s old
    s2.onFrame(sentFrame(3));
    expect(s2.send({ text: "b", dst: "*", priority: 0, sign: false }, LIMITS).entry.ref).toBe(4);
  });

  it("a reference used a moment ago is skipped when the counter comes round", () => {
    const r = new Rig();
    r.s = new TextSender({ now: () => r.t, firstRef: 65535 });
    const a = r.add("a");
    r.s.onFrame(sentFrame(a.entry.ref));
    const b = r.add("b"); // 1
    r.s.onFrame(sentFrame(b.entry.ref));
    const s2 = new TextSender({ now: () => r.t, firstRef: 2 });
    s2.restore([{ ...b.entry, id: 9, ref: 3, state: "sent" }]);
    const c = s2.send({ text: "c", dst: "*", priority: 0, sign: false }, LIMITS);
    expect(c.entry.ref).toBe(2);
    s2.onFrame(sentFrame(2));
    const d = s2.send({ text: "d", dst: "*", priority: 0, sign: false }, LIMITS);
    expect(d.entry.ref).toBe(4); // 3 was used a moment ago
  });

  it("the same text sent twice by the user is two messages with two references", () => {
    const r = new Rig();
    const a = r.add("same");
    const b = r.add("same");
    expect(a.entry.ref).not.toBe(b.entry.ref);
  });
});

describe("restore", () => {
  it("a text that was waiting at the end of the last run is not_confirmed, never sent by itself", () => {
    const r = new Rig();
    const a = r.add("a");
    const saved = r.s.entries();
    const fresh = new TextSender({ now: () => r.t, firstRef: 50 });
    fresh.restore(saved);
    expect(fresh.entries()[0]).toMatchObject({ id: a.entry.id, state: "not_confirmed", reason: "app_restart" });
    expect(fresh.tick()).toEqual([]);
    const out = fresh.retry(a.entry.id);
    expect(frames(out)).toHaveLength(1);
    expect(fresh.send({ text: "n", dst: "*", priority: 0, sign: false }, LIMITS).entry.id).toBeGreaterThan(a.entry.id);
  });
});
