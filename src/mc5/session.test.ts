// The session against the rules of the brief: QUERY, availability, errors, the queue, texts and the database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildQuery } from "./link";
import { Mc5Error } from "./sessionTypes";
import { adv as advance, flush, kit, nodeBytes, opOf, stateBytes, up } from "./sessionKit";
import type { Kit } from "./sessionKit";
import { TextError } from "./textSender";
import { Kind } from "./types";
import { sample } from "./transferFake";

const QUERY = buildQuery()[2];
const queries = (k: Kit): number => k.sent.filter((f) => opOf(f) === QUERY).length;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("QUERY and availability", () => {
  it("QUERY three times at 3 s, then silence: not available", async () => {
    const k = kit();
    await k.s.start();
    k.s.connected(true);
    await flush();
    expect(queries(k)).toBe(1);
    await advance(3000);
    expect(queries(k)).toBe(2);
    await advance(3000);
    expect(queries(k)).toBe(3);
    await advance(60_000);
    expect(queries(k)).toBe(3);
    expect(k.s.status().available).toBe(false);
    expect(k.sent.length).toBe(3);
  });

  it("a STATE stops the QUERY; configDone and every reconnect ask again", async () => {
    const k = kit();
    await up(k);
    await advance(10_000);
    expect(queries(k)).toBe(1);
    expect(k.s.status().available).toBe(true);
    k.s.configDone();
    await flush();
    expect(queries(k)).toBe(2);
    k.s.connected(false);
    k.s.connected(true);
    await flush();
    expect(queries(k)).toBe(3);
    await advance(3000);
    expect(queries(k)).toBe(4); // no STATE since the reconnect
  });

  it("a STATE that comes late or by itself still counts", async () => {
    const k = kit();
    await k.s.start();
    k.s.connected(true);
    await advance(30_000);
    expect(k.s.status().available).toBe(false);
    k.s.onFrame(stateBytes({ call: "DL1ABC-9" }));
    expect(k.s.status()).toMatchObject({ available: true, call: "DL1ABC-9", listen: 5 });
    expect(k.statuses).toEqual([true]);
  });

  it("mode and features change at any time; an unparseable STATE is not available and forgets the old values", async () => {
    const k = kit();
    await up(k, { features: 31 });
    k.s.onFrame(stateBytes({ features: 1 }));
    expect(k.s.status().features).toBe(1);
    k.s.onFrame(stateBytes({ listen: 4 }));
    expect(k.s.status()).toMatchObject({ available: false, listen: 4 });
    k.s.onFrame(stateBytes({ listen: 5, textMax: 150 }));
    expect(k.s.status()).toMatchObject({ available: true, textMax: 150 });
    const bad = stateBytes({ listen: 5 });
    bad[4] = 7; // listen mode 7 is unknown
    expect(k.s.onFrame(bad)).toBe(true);
    expect(k.s.status()).toMatchObject({ available: false, listen: null, features: 0, textMax: 0, call: "" });
  });

  it("onFrame: 0x4D is handled, 0x40 and the rest are left to the old parser, nothing throws", async () => {
    const seen: string[] = [];
    const k = kit({ rawText: (r) => { seen.push(r.text); throw new Error("hook broken"); } });
    await up(k);
    expect(k.s.onFrame(nodeBytes({ op: "txNeed", xid: 1, index: 0, count: 1 }))).toBe(true);
    expect(k.s.onFrame(Uint8Array.from([0x4d, 200, 0x81, 1]))).toBe(true); // lies about its length
    expect(k.s.onFrame(Uint8Array.from([0x40, 0x3a, 1]))).toBe(false);
    expect(k.s.onFrame(Uint8Array.from([0x41, 2, 3]))).toBe(false);
    expect(k.s.onFrame(new Uint8Array(0))).toBe(false);
    expect(seen).toEqual([]); // not a text frame
  });
});

describe("mode 4 and errors", () => {
  it("mode 4: nothing leaves the app, also no text with priority 0", async () => {
    const k = kit();
    await up(k, { listen: 4 });
    const before = k.sent.length;
    await expect(k.s.sendText({ text: "hi", dst: "DL1ABC", priority: 0, sign: false })).rejects.toMatchObject({ reason: "not_available" });
    await expect(k.s.startObject({ dest: "DL1ABC", kind: Kind.file, format: 0, name: "a", data: sample(10) }))
      .rejects.toBeInstanceOf(Mc5Error);
    expect(k.s.sendFrame(Uint8Array.from([4, 0x4d, 0x08, 0]))).toBe(false);
    await advance(20_000);
    expect(k.sent.length).toBe(before);
  });

  it("not_available, feature_missing, too_big and the reasons of TextError and TransferError", async () => {
    const k = kit();
    await k.s.start();
    await expect(k.s.sendText({ text: "x", dst: "DL1ABC", priority: 0, sign: false })).rejects.toMatchObject({ reason: "not_connected" });
    k.s.connected(true);
    k.s.onFrame(stateBytes({ features: 4, textMax: 20, imageLimit: 100 }));
    await expect(k.s.sendText({ text: "x", dst: "DL1ABC", priority: 1, sign: false })).rejects.toMatchObject({ reason: "feature_missing" });
    await expect(k.s.sendText({ text: "x".repeat(21), dst: "DL1ABC", priority: 0, sign: false })).rejects.toMatchObject({ reason: "too_big" });
    await expect(k.s.sendText({ text: "", dst: "DL1ABC", priority: 0, sign: false })).rejects.toBeInstanceOf(TextError);
    k.s.onFrame(stateBytes({ features: 1, textMax: 20 })); // EMCOM without signatures
    await expect(k.s.sendText({ text: "x", dst: "DL1ABC", priority: 1, sign: true })).rejects.toMatchObject({ reason: "feature_missing" });
    k.s.onFrame(stateBytes({ features: 4, textMax: 20, imageLimit: 100 }));
    const o = { dest: "DL1ABC", format: 0, name: "a" };
    await expect(k.s.startObject({ ...o, kind: Kind.voice, data: sample(10) })).rejects.toMatchObject({ reason: "feature_missing" });
    await expect(k.s.startObject({ ...o, kind: Kind.image, data: sample(101) })).rejects.toMatchObject({ reason: "too_big" });
    await expect(k.s.startObject({ ...o, kind: Kind.image, data: new Uint8Array(0) })).rejects.toMatchObject({ reason: "empty" });
    await expect(k.s.startObject({ ...o, dest: "*", kind: Kind.image, data: sample(10) })).rejects.toMatchObject({ reason: "bad_dest" });
  });
});

describe("a mode change with frames waiting", () => {
  it("what waits in the queue is dropped when the node leaves mode 5", async () => {
    const k = kit();
    await up(k);
    const hold = { open: (): void => undefined };
    k.net.delay = new Promise<void>((res) => { hold.open = res; });
    await k.s.sendText({ text: "one", dst: "DL1ABC", priority: 0, sign: false }); // in flight, waits for the write
    await k.s.sendText({ text: "two", dst: "DL1ABC", priority: 0, sign: false });
    k.s.sendFrame(Uint8Array.from([5, 0x4d, 0x08, 0, 0]));
    await flush();
    k.s.onFrame(stateBytes({ listen: 4 }));
    const from = k.sent.length;
    k.net.delay = null;
    hold.open();
    await advance(5000);
    expect(k.sent.slice(from).filter((f) => opOf(f) !== QUERY).length).toBeLessThanOrEqual(1);
  });
});

describe("texts and the database", () => {
  const text = { text: "hello", dst: "DL1ABC", priority: 1 as const, sign: false };

  it("a text goes out, SENT settles it, events and saves come once per change", async () => {
    const k = kit();
    await up(k);
    const e = await k.s.sendText(text);
    await flush();
    expect(k.sent.filter((f) => opOf(f) === 0x02).length).toBeGreaterThan(0);
    k.s.onFrame(nodeBytes({ op: "sent", ref: e.ref, result: 0, parts: 1, msgId: 99 }));
    await flush();
    expect(k.texts.map((t) => t.state)).toEqual(["waiting", "sent"]);
    expect(k.db.textRows.get(e.id)?.state).toBe("sent");
    k.s.onFrame(nodeBytes({ op: "sent", ref: e.ref, result: 0, parts: 1, msgId: 99 })); // the same again
    await flush();
    expect(k.texts.length).toBe(2);
  });

  it("a failing or hanging database never stops sending, the log has no text", async () => {
    const k = kit();
    await up(k);
    k.db.saveFails = true;
    const a = await k.s.sendText({ ...text, text: "SECRETTEXT" });
    await flush();
    expect(k.sent.some((f) => opOf(f) === 0x02)).toBe(true);
    k.db.saveFails = false;
    k.db.saveHangs = true;
    k.s.onFrame(nodeBytes({ op: "sent", ref: a.ref, result: 0, parts: 1, msgId: 5 }));
    const b = await k.s.sendText({ ...text, text: "second" });
    await advance(5000);
    expect(k.texts.find((t) => t.id === b.id)?.state).toBe("waiting");
    expect(k.sent.filter((f) => opOf(f) === 0x02).length).toBeGreaterThanOrEqual(2);
    await advance(30_000);
    expect(k.logs.some((l) => l.includes("text not saved"))).toBe(true);
    expect(k.logs.join("\n")).not.toContain("SECRETTEXT");
  });

  it("texts of an earlier run come back; a waiting one is not confirmed and saved so; removal reaches the database", async () => {
    const k = kit();
    k.db.loaded = [{ id: 4, ref: 9, state: "waiting", reason: null, dst: "DL1ABC", text: "old", priority: 0, sign: false, at: 1, msgId: null }];
    await k.s.start();
    expect(k.texts.map((t) => `${t.id}:${t.state}`)).toEqual(["4:not_confirmed"]);
    expect(k.db.textRows.get(4)?.state).toBe("not_confirmed");
    await k.s.removeText(4);
    await flush();
    expect(k.db.textRows.has(4)).toBe(false);
  });
});

describe("hooks and blocked stations", () => {
  it("proofs and keys of a blocked station never reach the hooks, errors do", async () => {
    const got: string[] = [];
    const k = kit({ proof: (f) => got.push(`proof ${f.sender}`), key: (f) => got.push(`key ${f.sender}`), error: () => got.push("error"), linkUp: () => got.push("up") });
    await up(k);
    k.blocked.add("DL9BAD");
    const body = [0, 0, 0, 0];
    const mk = (op: number, who: string): Uint8Array => Uint8Array.from([0x4d, 4 + who.length + body.length, op, who.length, ...new TextEncoder().encode(who), ...body]);
    k.s.onFrame(mk(0x88, "DL9BAD"));
    k.s.onFrame(mk(0x88, "DL1ABC"));
    k.s.onFrame(mk(0x89, "DL1ABC"));
    k.s.onFrame(nodeBytes({ op: "error", operation: 2, ref: 1, reason: 9 }));
    expect(got).toEqual(["up", "proof DL1ABC", "key DL1ABC", "error"]);
  });
});
