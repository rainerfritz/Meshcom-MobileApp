import { describe, expect, it } from "vitest";
import { rowHash } from "./rowHash";
import { Assembler, BATCH_DELAY_MS, ECHO_WAIT_MS, MAX_GROUPS, OwnTexts, ProofBatch, WINDOW_MS } from "./proofTexts";
import type { Signed, WholeText } from "./proofTexts";
import type { RawText } from "./types";

const raw = (id: number, text: string, sender = "DL1ABC-1", dest = "*"): RawText => ({ msgId: id, sender, dest, text });
const clock = (): { t: number; f: () => number } => {
  const c = { t: 1000, f: () => c.t };
  return c;
};
const anyCut = (): boolean => true; // short parts; the cuts themselves: splitRule.test.ts
const part = (k: number, n: number, s: string): string => `(${k}/${n}) ${s}`;

describe("Assembler", () => {
  it("a whole text passes at once, marker and {123 taken off", () => {
    const w = new Assembler(clock().f, anyCut).add(raw(5, "[EMCOM] Hello {123"))[0];
    expect(w).toMatchObject({ call: "DL1ABC-1", dest: "*", msgId: 5, priority: 1, text: "Hello ", parts: 1 });
    expect(w?.rows).toEqual([{ msgId: 5, hashHex: rowHash("*", "[EMCOM] Hello {123"), at: null }]);
  });

  it("parts in any order are joined without anything in between; id of part 1, priority of its marker", () => {
    const a = new Assembler(clock().f, anyCut);
    expect(a.add(raw(102, part(3, 3, "c")))).toEqual([]);
    expect(a.add(raw(100, "[EMCOM!] " + part(1, 3, "a ")))).toEqual([]);
    const w = a.add(raw(101, part(2, 3, " b ")))[0];
    expect(w).toMatchObject({ msgId: 100, priority: 2, text: "a  b c", parts: 3 });
    expect(w?.rows.map((r) => r.msgId)).toEqual([100, 101, 102]);
    expect(w?.rows[1]?.hashHex).toBe(rowHash("*", part(2, 3, " b ")));
  });

  it("a text can start at 999 and go on at 0", () => {
    const a = new Assembler(clock().f, anyCut);
    expect(a.add(raw(0, part(2, 2, "y")))).toEqual([]);
    expect(a.add(raw(999, part(1, 2, "x")))[0]?.text).toBe("xy");
  });

  it("a retry copy with bits 10 and 11 changed is the same part", () => {
    const a = new Assembler(clock().f, anyCut);
    expect(a.add(raw(7, part(1, 2, "a")))).toEqual([]);
    expect(a.add(raw(7 | 0x400, part(1, 2, "a")))).toEqual([]);
    expect(a.add(raw(8 | 0x800, part(2, 2, "b")))[0]?.text).toBe("ab");
  });

  it("other sender, destination or total do not mix", () => {
    const a = new Assembler(clock().f, anyCut);
    a.add(raw(7, part(1, 2, "a")));
    expect(a.add(raw(8, part(2, 2, "b"), "DL1ABC-2"))).toEqual([]);
    expect(a.add(raw(8, part(2, 2, "b"), "DL1ABC-1", "20"))).toEqual([]);
    expect(a.add(raw(8, part(2, 3, "b")))).toEqual([]);
    expect(a.add(raw(8, part(2, 2, "b")))[0]?.text).toBe("ab");
  });

  it("a forged part before or after the genuine one does not use up the text", () => {
    const a = new Assembler(clock().f, anyCut);
    a.add(raw(7, part(1, 2, "a")));
    expect(a.add(raw(8, part(2, 2, "junk"))).map((w) => w.text)).toEqual(["ajunk"]);
    expect(a.add(raw(8, part(2, 2, "b"))).map((w) => w.text)).toEqual(["ab"]);
    expect(a.add(raw(7, part(1, 2, "x"))).map((w) => w.text).sort()).toEqual(["xb", "xjunk"]);
    expect(a.add(raw(8, part(2, 2, "b")))).toEqual([]);
  });

  it("a flood of forged parts and lookups costs little and stays bounded", () => {
    const a = new Assembler(clock().f, anyCut);
    const start = Date.now();
    for (let g = 0; g < 100; g++) for (let v = 0; v < 4; v++) for (let k = 1; k <= 4; k++) a.add(raw(k - 1, part(k, 4, `v${v}`), "X1", `D${g}`));
    const built = Date.now() - start;
    for (let i = 0; i < 10_000; i++) a.find("X1", new Uint8Array(8).fill(i));
    expect(a["whole"].size).toBeLessThanOrEqual(2000);
    expect(Date.now() - start - built).toBeLessThan(500);
    expect(built).toBeLessThan(5000);
  });

  it("at most 200 groups and 30 minutes", () => {
    const c = clock();
    const a = new Assembler(c.f, anyCut);
    for (let i = 0; i < MAX_GROUPS + 5; i++) a.add(raw(1, part(1, 2, "a"), `S${i}`));
    expect(a.add(raw(2, part(2, 2, "b"), "S0"))).toEqual([]); // group 0 is gone
    expect(a.add(raw(2, part(2, 2, "b"), "S50"))[0]?.text).toBe("ab");
    a.add(raw(2000, part(1, 2, "a")));
    c.t += WINDOW_MS + 1;
    expect(a.add(raw(2001, part(2, 2, "b")))).toEqual([]);
  });
});

const whole = (id: number, text: string, over: Partial<WholeText> = {}): WholeText =>
  ({ call: "DK5EN-1", dest: "20", msgId: id, priority: 1, text, parts: 1, rows: [{ msgId: id, hashHex: "00", at: null }], ...over });
const want = { priority: 1 as const, dst: "20", text: "Hello world" };

describe("OwnTexts", () => {
  it("SENT then echo, and echo then SENT", () => {
    const o = new OwnTexts(clock().f);
    o.expect(1, want);
    expect(o.onSent(1, 77, 1)).toBeNull();
    expect(o.onEcho(whole(77 | 0x400, "Hello world"))?.msgId).toBe(77 | 0x400);
    o.expect(2, want);
    expect(o.onEcho(whole(90, "Hello world"))).toBeNull();
    expect(o.onSent(2, 90, 1)?.msgId).toBe(90);
  });

  it("other words, priority or destination are not signed and do not stop the genuine echo", () => {
    const o = new OwnTexts(clock().f);
    o.expect(1, want);
    o.onSent(1, 77, 1);
    expect(o.onEcho(whole(77, "Other words"))).toBeNull();
    expect(o.onEcho(whole(77, "Hello world", { priority: 0 }))).toBeNull();
    expect(o.onEcho(whole(77, "Hello world", { dest: "21" }))).toBeNull();
    expect(o.onEcho(whole(77, "Hello world", { dest: "OE1X,*,20" }))?.text).toBe("Hello world");
  });

  it("what the node changes does not count: a line end, the ends, the bracket", () => {
    const o = new OwnTexts(clock().f);
    o.expect(1, { ...want, text: "Hello\nworld {x " });
    o.onSent(1, 5, 1);
    expect(o.onEcho(whole(5, "Hello world (x"))).not.toBeNull();
  });

  it("a missing space makes another text: \"10 0 m\" is not \"100 m\"", () => {
    const o = new OwnTexts(clock().f);
    o.expect(1, { ...want, text: "go 10 0 m" });
    o.onSent(1, 5, 1);
    expect(o.onEcho(whole(5, "go 100 m"))).toBeNull();
    expect(o.onEcho(whole(5, "go 10 0 m"))).not.toBeNull();
  });

  it("parts must agree; forget drops the text", () => {
    const o = new OwnTexts(clock().f);
    o.expect(1, want);
    o.onSent(1, 5, 2);
    expect(o.onEcho(whole(5, "Hello world"))).toBeNull();
    o.forget(1);
    expect(o.onEcho(whole(5, "Hello world", { parts: 2 }))).toBeNull();
  });

  it("no echo 10 minutes after SENT: one lost; a text never SENT is no loss", () => {
    const c = clock();
    const o = new OwnTexts(c.f);
    o.expect(1, want);
    o.expect(2, want);
    o.onSent(1, 5, 1);
    c.t += ECHO_WAIT_MS;
    expect(o.expire()).toBe(0);
    c.t += 1;
    expect(o.expire()).toBe(1);
    expect(o.expire()).toBe(0);
  });
});

const sig = (call: string, n: number): Signed => ({ call, item: { msgId: n, hash: new Uint8Array(8) }, rows: [] });

describe("ProofBatch", () => {
  it("at once, at 10, after 60 s", () => {
    const c = clock();
    const b = new ProofBatch(c.f);
    expect(b.add(sig("A", 1), false)).toBe(false);
    expect(b.due()).toBe(false);
    c.t += BATCH_DELAY_MS;
    expect(b.due()).toBe(true);
    expect(b.add(sig("A", 2), true)).toBe(true);
    expect(b.take()).toHaveLength(2);
    for (let i = 0; i < 9; i++) expect(b.add(sig("A", i), false)).toBe(false);
    expect(b.add(sig("A", 9), false)).toBe(true);
    expect(b.take()).toHaveLength(10);
    expect(b.size).toBe(0);
  });

  it("at most 10 per proof, one callsign per proof", () => {
    const b = new ProofBatch(clock().f);
    for (let i = 0; i < 12; i++) b.add(sig("A", i), false);
    b.add(sig("B", 1), false);
    expect(b.take()).toHaveLength(10);
    expect(b.take().map((s) => s.call)).toEqual(["A", "A"]);
    expect(b.take().map((s) => s.call)).toEqual(["B"]);
  });
});
