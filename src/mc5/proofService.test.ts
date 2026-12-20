import { describe, expect, it } from "vitest";
import { buildKeyBody, buildProofBody, makeKeyPair, maskId, messageHash, parseProofBody, toHex } from "./proof";
import { ProofBook } from "./proofBook";
import { judgeAll } from "./judge";
import { ProofService } from "./proofService";
import { rowHash } from "./rowHash";
import vectors from "./testdata/split_vectors.json";
import type { KeyInfo, KeyPair, ProofMark, TextEntry } from "./types";

const CALL = "DK5EN-1";
const OTHER = "OE1ABC-1";
const T0 = 1_800_000_000_000;
const SENDS = 3;

function world(realCuts = false) {
  const w = {
    ms: T0, st: 0, pair: makeKeyPair() as KeyPair | null, node: { call: CALL, canSign: true }, accept: true, ref: 0,
    sent: [] as Uint8Array[], marks: [] as ProofMark[], stored: [] as { m: ProofMark; force: boolean }[],
    notices: [] as [number, number][], logs: [] as string[], dbFail: false, rows: [] as ProofMark[],
  };
  const book = new ProofBook(() => w.ms / 1000, () => w.st / 1000);
  const svc = new ProofService({
    book, genuine: realCuts ? undefined : () => true, // short parts in most tests
    marks: {
      upsert: async (m, force = false) => {
        if (w.dbFail) throw new Error("disk full");
        w.stored.push({ m, force });
        return true;
      },
      recent: async (_n, call) => w.rows.filter((r) => call === undefined || r.call === call),
    },
    pair: () => w.pair, node: () => w.node,
    send: (f) => (w.accept ? (w.sent.push(f), true) : false), ref: () => ++w.ref,
    now: () => w.ms, steady: () => w.st, mark: (m) => w.marks.push(m), notice: (r, n) => w.notices.push([r, n]),
    log: (_l, msg) => w.logs.push(msg),
  });
  return { w, book, svc };
}
type World = ReturnType<typeof world>;

const entry = (ref: number, text: string, priority: 0 | 1 | 2 = 1, dst = "20"): TextEntry =>
  ({ id: ref, ref, state: "sent", reason: null, dst, text, priority, sign: true, at: 0, msgId: null });
const marker = (p: number): string => (p === 2 ? "[EMCOM!] " : p === 1 ? "[EMCOM] " : "");
const raw = (id: number, text: string, sender = CALL, dest = "20") => ({ msgId: id, sender, dest, text });
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const body = (f: Uint8Array): Uint8Array => f.slice(5);
const refOf = (f: Uint8Array): number => (f[3] as number) | ((f[4] as number) << 8);

/** An own text: expected, SENT, echo. */
function own(x: World, ref: number, id: number, text: string, priority: 0 | 1 | 2 = 1): void {
  const e = entry(ref, text, priority);
  x.svc.expect(e);
  x.svc.onSent(e, id, 1);
  x.svc.onRaw(raw(id, marker(priority) + text));
}

describe("own texts", () => {
  it("EMCOM goes at once and a receiver with the public key shows it confirmed", () => {
    const x = world();
    own(x, 1, 77, "Hello");
    expect(x.w.sent).toHaveLength(1);
    const proof = parseProofBody(body(x.w.sent[0] as Uint8Array));
    expect(proof.utc).toBe(T0 / 1000);
    const pair = x.w.pair as KeyPair;
    const rb = new ProofBook(() => T0 / 1000);
    rb.addKey(CALL, buildKeyBody(pair, CALL, T0 / 1000));
    rb.confirmKey(CALL, pair.publicKey);
    const hash = messageHash(CALL, 77, 1, "20", "Hello");
    rb.addMessage(CALL, 77, hash);
    expect(rb.addProof(CALL, body(x.w.sent[0] as Uint8Array))).toBe(true);
    expect(rb.state(CALL, 77, hash).state).toBe("confirmed");
  });

  it("normal texts wait for 10 messages or 60 s; an EMCOM text takes the waiting ones along", () => {
    const x = world();
    own(x, 1, 10, "a", 0);
    own(x, 2, 11, "b", 0);
    expect(x.w.sent).toHaveLength(0);
    x.w.st += 59_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(0);
    x.w.st += 1000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(1);
    expect(parseProofBody(body(x.w.sent[0] as Uint8Array)).items).toHaveLength(2);
    own(x, 3, 12, "c", 0);
    own(x, 4, 13, "d", 2);
    expect(parseProofBody(body(x.w.sent[1] as Uint8Array)).items).toHaveLength(2);
    for (let i = 0; i < 10; i++) own(x, 10 + i, 100 + i, `n${i}`, 0);
    expect(x.w.sent).toHaveLength(3);
    expect(parseProofBody(body(x.w.sent[2] as Uint8Array)).items).toHaveLength(10);
  });

  it("every part of a long text gets the mark of this phone, once", () => {
    const x = world();
    const e = entry(1, "ab cd");
    x.svc.expect(e);
    x.svc.onSent(e, 200, 2);
    x.svc.onRaw(raw(201, "(2/2) cd"));
    x.svc.onRaw(raw(200, "[EMCOM] (1/2) ab "));
    expect(x.w.marks).toHaveLength(2);
    expect(x.w.marks.map((m) => m.hashHex).sort()).toEqual([rowHash("20", "(2/2) cd"), rowHash("20", "[EMCOM] (1/2) ab ")].sort());
    expect(x.w.marks.every((m) => m.state === "signed_own" && m.call === CALL && m.keyHex === "" && m.at === T0)).toBe(true);
    expect(x.w.marks.map((m) => m.msgId).sort()).toEqual([200, 201]);
    expect(parseProofBody(body(x.w.sent[0] as Uint8Array)).items).toHaveLength(1);
  });

  it("an echo with our callsign and the right id but other words is not signed and does not stop the genuine echo", () => {
    const x = world();
    const e = entry(1, "Hello world");
    x.svc.expect(e);
    x.svc.onSent(e, 77, 1);
    x.svc.onRaw(raw(77, "[EMCOM] Evil words"));
    expect(x.w.sent).toHaveLength(0);
    expect(x.w.marks).toHaveLength(0);
    x.svc.onRaw(raw(77, "[EMCOM] Helloworld"));
    expect(x.w.sent).toHaveLength(0);
    x.svc.onRaw(raw(77, "[EMCOM] Hello world"));
    expect(x.w.sent).toHaveLength(1);
    const proof = parseProofBody(body(x.w.sent[0] as Uint8Array));
    expect(toHex(proof.items[0]?.hash as Uint8Array)).toBe(toHex(messageHash(CALL, 77, 1, "20", "Hello world")));
  });

  it("another priority or destination is not signed either", () => {
    const x = world();
    const e = entry(1, "Hi");
    x.svc.expect(e);
    x.svc.onSent(e, 5, 1);
    x.svc.onRaw(raw(5, "Hi"));
    x.svc.onRaw(raw(5, "[EMCOM] Hi", CALL, "99"));
    expect(x.w.sent).toHaveLength(0);
  });

  it("no echo within 10 minutes after SENT: notice(6, 1); never SENT: no notice", () => {
    const x = world();
    const e = entry(1, "Hi");
    x.svc.expect(e);
    x.svc.expect(entry(2, "Never sent"));
    x.svc.onSent(e, 5, 1);
    x.w.st += 600_000;
    x.svc.tick();
    expect(x.w.notices).toEqual([]);
    x.w.st += 1000;
    x.svc.tick();
    expect(x.w.notices).toEqual([[6, 1]]);
    x.w.st += 3_600_000;
    x.svc.tick();
    expect(x.w.notices).toEqual([[6, 1]]);
  });
});

describe("sending", () => {
  it("without a key or a node that can sign the job waits, is tried every 10 s, and is given up after 10 minutes with notice(6, n) and no mark", () => {
    const x = world();
    x.w.node.canSign = false;
    own(x, 1, 77, "Hello");
    expect(x.w.sent).toHaveLength(0);
    x.w.st += 10_000;
    x.svc.tick();
    x.w.pair = null;
    x.w.node.canSign = true;
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(0);
    x.w.pair = makeKeyPair();
    x.w.st += 5000; // not due yet
    x.svc.tick();
    expect(x.w.sent).toHaveLength(0);
    x.w.st += 5000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(1);

    const y = world();
    y.w.node.canSign = false;
    own(y, 1, 77, "Hello");
    for (let i = 0; i < 61; i++) {
      y.w.st += 10_000;
      y.svc.tick();
    }
    expect(y.w.notices).toEqual([[6, 1]]);
    expect(y.w.marks).toEqual([]);
    expect(y.w.sent).toHaveLength(0);
  });

  it("a send that is not queued is tried again", () => {
    const x = world();
    x.w.accept = false;
    own(x, 1, 77, "Hello");
    x.w.accept = true;
    expect(x.w.marks).toEqual([]);
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(1);
    expect(x.w.marks).toHaveLength(1);
  });

  it("ERROR reason 6: three sends in total, then not_signed with force, notice and resend() sends it again", async () => {
    const x = world();
    own(x, 1, 77, "Hello");
    for (let i = 1; i < SENDS; i++) {
      expect(x.svc.onError({ op: "error", operation: 0x08, ref: refOf(x.w.sent[i - 1] as Uint8Array), reason: 6 })).toBe(true);
      expect(x.w.sent).toHaveLength(i + 1);
    }
    expect(x.svc.onError({ op: "error", operation: 0x08, ref: refOf(x.w.sent[2] as Uint8Array), reason: 6 })).toBe(true);
    expect(x.w.sent).toHaveLength(3);
    expect(x.w.notices).toEqual([[6, 1]]);
    expect(x.w.marks.at(-1)?.state).toBe("not_signed");
    await tick();
    expect(x.w.stored.at(-1)).toMatchObject({ force: true, m: { state: "not_signed" } });
    expect(x.svc.resend()).toBe(true);
    expect(x.w.sent).toHaveLength(4);
    expect(x.w.marks.at(-1)?.state).toBe("signed_own");
    expect(x.svc.resend()).toBe(false);
  });

  it("every other reason fails at once; other operations are not ours", () => {
    const x = world();
    own(x, 1, 77, "Hello");
    expect(x.svc.onError({ op: "error", operation: 0x09, ref: 1, reason: 12 })).toBe(false);
    expect(x.svc.onError({ op: "error", operation: 0x08, ref: refOf(x.w.sent[0] as Uint8Array), reason: 9 })).toBe(true);
    expect(x.w.sent).toHaveLength(1);
    expect(x.w.notices).toEqual([[9, 1]]);
    expect(x.w.marks.at(-1)?.state).toBe("not_signed");
  });

  it("failed jobs are kept for 10 jobs and 30 minutes", () => {
    const x = world();
    for (let i = 0; i < 12; i++) {
      own(x, i + 1, 100 + i, `t${i}`);
      x.svc.onError({ op: "error", operation: 0x08, ref: refOf(x.w.sent[i] as Uint8Array), reason: 12 });
    }
    expect(x.svc.resend()).toBe(true);
    expect(x.w.sent).toHaveLength(12 + 10);
    const y = world();
    own(y, 1, 5, "a");
    y.svc.onError({ op: "error", operation: 0x08, ref: refOf(y.w.sent[0] as Uint8Array), reason: 12 });
    y.w.st += 30 * 60_000 + 1;
    expect(y.svc.resend()).toBe(false);
  });

  it("linkLost within 5 s after queueing: the job goes again after the reconnect; later it does not", () => {
    const x = world();
    own(x, 1, 77, "Hello");
    x.w.st += 4000;
    x.svc.linkLost();
    x.w.node.canSign = false;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(1);
    x.w.node.canSign = true;
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(2);
    expect(x.w.marks.map((m) => m.state)).toEqual(["signed_own", "not_signed", "signed_own"]); // not "signed" while it waits

    const y = world();
    own(y, 1, 77, "Hello");
    y.w.st += 6000;
    y.svc.linkLost();
    y.w.st += 20_000;
    y.svc.tick();
    expect(y.w.sent).toHaveLength(1);
    // the node has it and can still refuse it after the reconnect
    y.svc.onError({ op: "error", operation: 0x08, ref: refOf(y.w.sent[0] as Uint8Array), reason: 12 });
    expect(y.w.notices).toEqual([[12, 1]]);
    expect(y.svc.resend()).toBe(true);
  });

  it("a proof lost in the send queue goes again", () => {
    const x = world();
    own(x, 1, 77, "Hello");
    x.svc.onLost(refOf(x.w.sent[0] as Uint8Array), false);
    expect(x.w.marks.at(-1)?.state).toBe("not_signed");
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(2);
    expect(x.w.marks.at(-1)?.state).toBe("signed_own");
  });

  it("writes that fail again and again: three tries, 10 s apart, then the user is told", () => {
    const x = world();
    own(x, 1, 77, "Hello");
    for (let i = 0; i < 600; i++) {
      const last = refOf(x.w.sent.at(-1) as Uint8Array);
      x.svc.onLost(last, true);
      x.w.st += 1000;
      x.svc.tick();
    }
    expect(x.w.sent).toHaveLength(3);
    expect(x.w.notices).toEqual([[6, 1]]);
    expect(x.svc.canResend()).toBe(true);
  });

  it("the app talks to another node now: said as such", () => {
    const x = world();
    x.w.accept = false;
    own(x, 1, 77, "Hello");
    x.w.node.call = "DL9XYZ-1";
    x.w.accept = true;
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.notices).toEqual([[100, 1]]);
  });

  it("SENT long after we had given up on it is signed all the same; hurry() sends what waits", () => {
    const x = world();
    const e = entry(1, "late", 0);
    x.svc.onSent(e, 5, 1);
    x.svc.onRaw(raw(5, "late"));
    expect(x.w.sent).toHaveLength(0);
    x.svc.hurry();
    expect(x.w.sent).toHaveLength(1);
  });

  it("another callsign of the node than the one the text was sent with: dropped, notice(100, n)", () => {
    const x = world();
    x.w.node.canSign = false;
    own(x, 1, 77, "Hello");
    x.w.node = { call: "DL9XYZ-2", canSign: true };
    x.w.st += 10_000;
    x.svc.tick();
    expect(x.w.sent).toHaveLength(0);
    expect(x.w.notices).toEqual([[100, 1]]);
    expect(x.w.marks).toEqual([]);
  });
});

/** A message of OTHER with a key the book knows. */
function stranger(x: World) {
  const pair = makeKeyPair();
  x.book.addKey(OTHER, buildKeyBody(pair, OTHER, T0 / 1000));
  const proofOf = (id: number, text: string, utc = T0 / 1000, prio: 0 | 1 | 2 = 1, dest = "20"): Uint8Array =>
    buildProofBody(pair, OTHER, utc, [{ msgId: maskId(id), hash: messageHash(OTHER, id, prio, dest, text) }]);
  return { pair, proofOf };
}
const proofRx = (b: Uint8Array) => ({ op: "proofRx" as const, sender: OTHER, body: b });

describe("received texts", () => {
  it("a forged message with the same id and another text never gets the mark of the genuine one", () => {
    const x = world();
    const s = stranger(x);
    x.svc.onRaw(raw(500, "[EMCOM] Genuine", OTHER));
    x.svc.onRaw(raw(500, "[EMCOM] Forged", OTHER));
    expect(x.w.marks).toEqual([]);
    x.svc.onProof(proofRx(s.proofOf(500, "Genuine")));
    expect(x.w.marks.map((m) => [m.hashHex, m.state])).toEqual([[rowHash("20", "[EMCOM] Genuine"), "signed"]]);
    x.svc.onRaw(raw(500 | 0x400, "[EMCOM] Forged again", OTHER));
    x.svc.refresh();
    expect(x.w.marks).toHaveLength(1);
  });

  const forged = (x: World, at: number, order: [number, string][], proofAt: number, proof: Uint8Array): void => {
    order.forEach(([k, t], i) => {
      if (i === proofAt) x.svc.onProof(proofRx(proof));
      x.svc.onRaw(raw(at + k - 1, `(${k}/3) ${t}`, OTHER));
    });
    if (proofAt >= order.length) x.svc.onProof(proofRx(proof));
  };
  it.each([0, 3, 5])("two forged parts between the genuine ones of a long text, proof after %d parts: the genuine text gets its mark", (proofAt) => {
    const x = world();
    const s = stranger(x);
    const hash = messageHash(OTHER, 300, 0, "20", "abc");
    const proof = buildProofBody(s.pair, OTHER, T0 / 1000, [{ msgId: 300, hash }]);
    forged(x, 300, [[1, "X"], [1, "a"], [2, "b"], [2, "Y"], [3, "c"]], proofAt, proof);
    expect(x.w.marks.map((m) => m.hashHex).sort()).toEqual(["(1/3) a", "(2/3) b", "(3/3) c"].map((t) => rowHash("20", t)).sort());
  });

  it("the words of a signed message sent again in other pieces get no mark, the genuine row does", () => {
    const x = world(true);
    const s = stranger(x);
    const text = "Exercise only: evacuate the school now";
    x.svc.onRaw(raw(300, "(1/2) Exercise only: ", OTHER));
    x.svc.onRaw(raw(301, "[EMCOM!] (2/2) evacuate the school now", OTHER));
    x.svc.onRaw(raw(301, "(2/2) evacuate the school now", OTHER));
    x.svc.onProof(proofRx(s.proofOf(300, text, T0 / 1000, 0)));
    expect(x.w.marks).toHaveLength(0);
    x.svc.onRaw(raw(300, text, OTHER));
    expect(x.w.marks.map((m) => m.hashHex)).toEqual([rowHash("20", text)]);
  });

  it("a long text as the node cuts it gets its marks, also when another possible cut of it came first", () => {
    const x = world(true);
    const s = stranger(x);
    const cut = (budget: number): string[] => (vectors.find((v) => v.budget === budget && (v.parts[0] as string).startsWith("[EMCOM] ")) as { parts: string[] }).parts;
    const text = cut(149).map((p) => p.replace(/^\[EMCOM\] \(\d\/\d\) /, "")).join("");
    x.svc.onProof(proofRx(s.proofOf(300, text)));
    for (const b of [149, 160]) {
      cut(b).forEach((p, i) => x.svc.onRaw(raw(300 + i, p, OTHER)));
      const have = new Set(x.w.marks.map((m) => m.hashHex));
      for (const p of cut(b)) expect(have.has(rowHash("20", p))).toBe(true);
    }
  });

  it("after the messages were cleared the same frames give their marks again", () => {
    const x = world();
    const s = stranger(x);
    const frames = (): void => { x.svc.onRaw(raw(301, "(2/2) cd", OTHER)); x.svc.onRaw(raw(300, "[EMCOM] (1/2) ab", OTHER)); };
    frames();
    x.svc.onProof(proofRx(s.proofOf(300, "abcd")));
    expect(x.w.marks).toHaveLength(2);
    x.svc.clear();
    x.svc.tick();
    expect(x.w.marks).toHaveLength(2);
    frames();
    expect(x.w.marks).toHaveLength(4);
  });

  it("the proof before the message, every part of a long text marked, only changes published", () => {
    const x = world();
    const s = stranger(x);
    x.book.confirmKey(OTHER, s.pair.publicKey);
    const proof = s.proofOf(300, "abcd");
    x.svc.onProof(proofRx(proof));
    x.svc.onRaw(raw(301, "(2/2) cd", OTHER));
    x.svc.onRaw(raw(300, "[EMCOM] (1/2) ab", OTHER));
    expect(x.w.marks.map((m) => m.state)).toEqual(["signed", "signed"]);
    expect(x.w.marks.map((m) => m.msgId).sort()).toEqual([300, 301]);
    expect(x.w.marks.every((m) => m.call === OTHER && m.keyHex === toHex(s.pair.publicKey) && !m.old)).toBe(true);
    x.svc.onProof(proofRx(proof));
    x.svc.refresh();
    x.svc.tick();
    x.svc.onRaw(raw(300 | 0x800, "[EMCOM] (1/2) ab", OTHER));
    expect(x.w.marks).toHaveLength(2);
  });

  it("sender in lower case is the same sender; junk is dropped without a trace", () => {
    const x = world();
    const s = stranger(x);
    x.svc.onRaw(raw(500, "[EMCOM] Hi", OTHER.toLowerCase()));
    const good = s.proofOf(500, "Hi");
    for (const junk of [new Uint8Array(0), new Uint8Array(85), good.slice(1), new Uint8Array(good.length).fill(7)]) x.svc.onProof(proofRx(junk));
    x.svc.onProof({ op: "proofRx", sender: "A\u0000B", body: good });
    expect(x.w.marks).toEqual([]);
    expect(x.w.logs).toEqual([]);
    x.svc.onProof(proofRx(good));
    expect(x.w.marks).toHaveLength(1);
  });

  it("an old proof shows old, as the book gives it", () => {
    const x = world();
    const s = stranger(x);
    x.svc.onRaw(raw(500, "[EMCOM] Hi", OTHER));
    x.svc.onProof(proofRx(s.proofOf(500, "Hi", T0 / 1000 - 3600)));
    expect(x.w.marks[0]).toMatchObject({ state: "signed", old: true, at: T0 });
  });

  it("keys added later: refresh() works the states out again", () => {
    const x = world();
    const pair = makeKeyPair();
    x.svc.onRaw(raw(500, "[EMCOM] Hi", OTHER));
    x.svc.onProof(proofRx(buildProofBody(pair, OTHER, T0 / 1000, [{ msgId: 500, hash: messageHash(OTHER, 500, 1, "20", "Hi") }])));
    expect(x.w.marks).toEqual([]);
    x.book.addKey(OTHER, buildKeyBody(pair, OTHER, T0 / 1000));
    x.svc.refresh();
    expect(x.w.marks.map((m) => m.state)).toEqual(["signed"]);
  });

  it("messages are followed for 30 minutes and at most 500", () => {
    const x = world();
    for (let i = 0; i < 520; i++) x.svc.onRaw(raw(i * 4, `[EMCOM] t${i}`, OTHER));
    expect(x.svc["shown"].size).toBe(500);
    x.w.st += 30 * 60_000 + 1;
    x.svc.tick();
    expect(x.svc["shown"].size).toBe(0);
  });

  it("a database failure is logged and the mark is shown all the same; writes keep their order", async () => {
    const x = world();
    const s = stranger(x);
    x.w.dbFail = true;
    x.svc.onRaw(raw(500, "[EMCOM] Hi", OTHER));
    x.svc.onProof(proofRx(s.proofOf(500, "Hi")));
    await tick();
    expect(x.w.marks).toHaveLength(1);
    expect(x.w.logs.some((l) => l.includes("not stored"))).toBe(true);
    x.w.dbFail = false;
    own(x, 1, 9, "a");
    own(x, 2, 10, "b");
    await tick();
    expect(x.w.stored.map((r) => r.m.msgId)).toEqual([9, 10]);
  });

  it("load() shows the stored marks and never rejects", async () => {
    const x = world();
    const m: ProofMark = { call: OTHER, msgId: 4, hashHex: "00".repeat(8), state: "signed", old: false, keyHex: "ab".repeat(32), at: 1 };
    x.w.rows = [m];
    await x.svc.load();
    expect(x.w.marks).toEqual([m]);
    const y = world();
    y.svc["d"].marks.recent = () => Promise.reject(new Error("db"));
    await expect(y.svc.load()).resolves.toBeUndefined();
  });
});

describe("the verdict", () => {
  it("a stranger who signs the same words first does not push the genuine proof out", () => {
    const x = world();
    const a = stranger(x);
    const b = stranger(x);
    x.svc.onRaw(raw(500, "[EMCOM] Hi", OTHER));
    x.svc.onProof(proofRx(b.proofOf(500, "Hi")));
    x.svc.onProof(proofRx(a.proofOf(500, "Hi")));
    expect(x.w.marks.map((m) => m.keyHex).sort()).toEqual([toHex(a.pair.publicKey), toHex(b.pair.publicKey)].sort());
    const known = [{ call: OTHER, fingerprint: "", keyHex: toHex(a.pair.publicKey), created: 0, confirmed: true, revoked: false }];
    expect(judgeAll(x.w.marks, T0, known)?.state).toBe("confirmed");
  });

  it("the rule and the book give the same answer", () => {
    const old = [false, true];
    for (const proofOld of old) for (const action of ["none", "confirmA", "confirmB", "revokeA", "revokeB", "confirmAthenRevokeA"]) {
      const x = world();
      const a = makeKeyPair();
      const b = makeKeyPair();
      x.book.addKey(OTHER, buildKeyBody(a, OTHER, T0 / 1000));
      x.book.addKey(OTHER, buildKeyBody(b, OTHER, T0 / 1000));
      if (action === "confirmA" || action === "confirmAthenRevokeA") x.book.confirmKey(OTHER, a.publicKey);
      if (action === "confirmB") x.book.confirmKey(OTHER, b.publicKey);
      if (action === "revokeA" || action === "confirmAthenRevokeA") x.book.addKey(OTHER, buildKeyBody(a, OTHER, T0 / 1000, true));
      if (action === "revokeB") x.book.addKey(OTHER, buildKeyBody(b, OTHER, T0 / 1000, true));
      const conf = x.book.confirmedKey(OTHER);
      const known: KeyInfo[] = x.book.knownKeys(OTHER).map((k) => ({
        call: OTHER, fingerprint: "", keyHex: toHex(k.publicKey), created: k.created,
        confirmed: conf !== null && toHex(conf) === toHex(k.publicKey), revoked: (k.flags & 1) !== 0,
      }));
      const hash = messageHash(OTHER, 4, 1, "20", "x");
      x.book.addMessage(OTHER, 4, hash);
      x.book.addProof(OTHER, buildProofBody(a, OTHER, T0 / 1000 - (proofOld ? 3600 : 0), [{ msgId: 4, hash }]));
      const book = x.book.state(OTHER, 4, hash);
      const marks = x.book.signers(OTHER, 4, hash).map((k): ProofMark => ({ call: OTHER, msgId: 4, hashHex: "00", state: "signed", old: k.old, keyHex: k.publicKeyHex, at: T0 }));
      const rule = judgeAll(marks, T0, known);
      expect([action, rule?.state, rule?.old]).toEqual([action, book.state, book.state !== "wrong_key" && book.old]);
    }
  });
});

describe("hostile input", () => {
  it("5,000 proofs and 5,000 texts from 1,000 callsigns keep every map bounded", () => {
    const x = world();
    const start = Date.now();
    const pair = makeKeyPair();
    for (let i = 0; i < 5000; i++) {
      const call = `X${i % 1000}`;
      const id = i % 2 === 0 ? 0xffffffff - i : i * 7919;
      x.svc.onRaw(raw(id, i % 3 === 0 ? "" : `[EMCOM] (${(i % 3) + 1}/3) odd ${i}`, i % 50 === 0 ? `${call}\u0000` : call, i % 7 === 0 ? "" : "20"));
      const junk = new Uint8Array(85 + 12 * (i % 3)).fill(i);
      x.svc.onProof({ op: "proofRx", sender: call, body: i % 10 === 0 ? buildProofBody(pair, call, T0 / 1000, [{ msgId: 4 * i, hash: new Uint8Array(8) }]) : junk });
    }
    expect(x.svc["shown"].size).toBeLessThanOrEqual(500);
    expect(x.svc["asm"]["groups"].size).toBeLessThanOrEqual(200);
    expect(Date.now() - start).toBeLessThan(20_000);
    own(x, 1, 0xffffffff, "end");
    expect(x.w.sent).toHaveLength(1);
  });
});
