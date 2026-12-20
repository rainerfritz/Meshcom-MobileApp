import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rig } from "../DBservices/mc5/testKit";
import type { HeardKey } from "../DBservices/mc5/keys";
import { KeyError, KeyService } from "./keyService";
import type { KeysView, SecretBackend } from "./keyService";
import { buildKeyBody, fingerprint, keyPairFromSeed, makeKeyPair, toHex } from "./proof";
import { ProofBook } from "./proofBook";
import type { KeyPair } from "./types";

const T0 = 1_800_000_000_000;
const NODE = "DK5EN-98";
const HOUR = 3_600_000;
const flush = async (): Promise<void> => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const bytesEq = (a: Uint8Array, b: Uint8Array): boolean => toHex(a) === toHex(b);

class Secret implements SecretBackend {
  value: string | null = null;
  seeds = new Set<string>(); readFails = false; writeMode: "ok" | "false" | "throw" = "ok"; writes = 0;
  async read(): Promise<string | null> { if (this.readFails) throw new Error("locked"); return this.value; }
  async write(v: string): Promise<boolean> {
    this.writes += 1;
    if (this.writeMode === "throw") throw new Error("denied");
    if (this.writeMode === "false") return false;
    this.value = v;
    this.seeds.add((JSON.parse(v) as { seed: string }).seed);
    return true;
  }
}

class Keys {
  rows: HeardKey[] = []; puts = 0; failList = false;
  async put(call: string, body: Uint8Array, heardAt: number): Promise<boolean> {
    this.puts += 1;
    const r = this.rows.find((x) => x.call === call && bytesEq(x.body, body));
    if (r) r.heardAt = heardAt; else this.rows.push({ call, body, heardAt, confirmed: false });
    return true;
  }
  async remove(call: string, body: Uint8Array): Promise<boolean> {
    const n = this.rows.length;
    this.rows = this.rows.filter((x) => !(x.call === call && bytesEq(x.body, body)));
    return n !== this.rows.length;
  }
  async setConfirmed(call: string, body: Uint8Array, c: boolean): Promise<boolean> {
    const r = this.rows.find((x) => x.call === call && bytesEq(x.body, body));
    if (!r) return false;
    if (c) for (const x of this.rows) if (x.call === call) x.confirmed = false;
    r.confirmed = c;
    return true;
  }
  async list(call?: string): Promise<HeardKey[]> {
    if (this.failList) throw new Error("db");
    return this.rows.filter((x) => call === undefined || x.call === call).sort((a, b) => a.heardAt - b.heardAt);
  }
}

interface Rig {
  svc: KeyService; secret: Secret; keys: Keys; book: ProofBook; clock: { t: number };
  node: { call: string; canSign: boolean }; sent: Uint8Array[]; views: KeysView[]; trust: string[]; notices: (string | number)[];
  learned: { n: number }; logs: string[]; sendOk: { v: boolean };
}

function make(opts: { secret?: Secret; keys?: Keys } = {}): Rig {
  const secret = opts.secret ?? new Secret();
  const keys = opts.keys ?? new Keys();
  const clock = { t: T0 };
  const book = new ProofBook(() => Math.floor(clock.t / 1000));
  const node = { call: NODE, canSign: true };
  const r = { secret, keys, book, clock, node, sent: [] as Uint8Array[], views: [] as KeysView[], trust: [] as string[], notices: [] as (string | number)[], learned: { n: 0 }, logs: [] as string[], sendOk: { v: true } };
  let ref = 100;
  const svc = new KeyService({
    book, secret, keys, now: () => clock.t, node: () => node, send: (f) => { if (r.sendOk.v) r.sent.push(f); return r.sendOk.v; },
    ref: () => (ref += 1), changed: (v) => r.views.push(v), trustChanged: (c) => r.trust.push(c), learned: () => { r.learned.n += 1; },
    notice: (kind, n) => r.notices.push(kind === "key" ? n : `${kind} ${n}`), log: (l, m) => r.logs.push(`${l} ${m}`),
  });
  return { ...r, svc };
}

async function ready(opts: { secret?: Secret; keys?: Keys } = {}): Promise<Rig> {
  const r = make(opts);
  await r.svc.load();
  return r;
}

/** Wait out the 1.5 s of each frame (n frames). */
async function pass(n = 1): Promise<void> { for (let i = 0; i < n; i += 1) await vi.advanceTimersByTimeAsync(1500); }
const refOf = (f: Uint8Array): number => f[f.length - 103]! | (f[f.length - 102]! << 8);
const bodyOf = (f: Uint8Array): Uint8Array => f.slice(f.length - 101);
const err = (ref: number, reason: number) => ({ op: "error" as const, operation: 0x09, ref, reason });
const stored = (s: Secret): { seed: string; created: number; sent: Array<{ call: string; at: number }>; revoke: Array<{ call: string; body: string }> } => JSON.parse(s.value ?? "null");

async function reason(p: Promise<unknown>): Promise<string> {
  try { await p; return "none"; } catch (e) { return e instanceof KeyError ? e.reason : "other"; }
}

async function sendOnce(r: Rig): Promise<void> {
  const p = r.svc.sendOwn();
  await pass();
  await p;
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

describe("secret store", () => {
  it("keeps the private key only in the secret, never in view, logs or events", async () => {
    const r = await ready();
    await r.svc.createOwn();
    const seed = toHex(r.svc.pair()!.seed);
    expect(stored(r.secret).seed).toBe(seed);
    expect(JSON.parse(r.secret.value!).v).toBe(1);
    r.keys.rows.length = 0;
    expect(JSON.stringify(r.svc.view())).not.toContain(seed);
    expect(JSON.stringify(r.views)).not.toContain(seed);
    expect(r.logs.join("\n")).not.toContain(seed);
    expect(r.keys.puts).toBe(0);
  });

  it.each([["read throws"], ["garbage"], ["wrong version"], ["short seed"]])("%s: storeOk false, no change, nothing written", async (kind) => {
    const s = new Secret();
    if (kind === "read throws") s.readFails = true;
    else s.value = kind === "garbage" ? "not json" : kind === "wrong version" ? JSON.stringify({ v: 2 }) : JSON.stringify({ v: 1, seed: "ab", created: 1, sent: [], revoke: [] });
    const before = s.value;
    const r = await ready({ secret: s });
    expect(r.svc.view().storeOk).toBe(false);
    expect(await reason(r.svc.createOwn())).toBe("no_store");
    expect(await reason(r.svc.replaceOwn())).toBe("no_store");
    expect(await reason(r.svc.importOwn(makeKeyPair(), 1, true))).toBe("no_store");
    expect(await reason(r.svc.sendOwn())).toBe("no_store");
    expect(s.writes).toBe(0);
    expect(s.value).toBe(before);
  });

  it.each(["false", "throw"] as const)("write %s: the change did not happen", async (mode) => {
    const r = await ready();
    r.secret.writeMode = mode;
    expect(await reason(r.svc.createOwn())).toBe("no_store");
    expect(r.svc.pair()).toBeNull();
    r.secret.writeMode = "ok";
    await r.svc.createOwn();
    const first = toHex(r.svc.pair()!.publicKey);
    r.secret.writeMode = mode;
    expect(await reason(r.svc.replaceOwn())).toBe("no_store");
    expect(toHex(r.svc.pair()!.publicKey)).toBe(first);
    expect(await reason(r.svc.importOwn(makeKeyPair(), 5, true))).toBe("no_store");
    expect(toHex(r.svc.pair()!.publicKey)).toBe(first);
  });

  it("createOwn twice: exists; exportOwn without a key: no_key", async () => {
    const r = await ready();
    expect(await reason(r.svc.exportOwn())).toBe("no_key");
    await r.svc.createOwn();
    expect(await reason(r.svc.createOwn())).toBe("exists");
    expect((await r.svc.exportOwn()).call).toBe(NODE);
  });
});

describe("replace and import", () => {
  async function sentKey(r: Rig): Promise<void> {
    await r.svc.createOwn();
    await sendOnce(r);
  }

  it("a key that was declared invalid on air cannot come back by import, also after a restart", async () => {
    const r = await ready();
    await sentKey(r);
    const back = await r.svc.exportOwn();
    const p = r.svc.replaceOwn();
    await pass(2);
    await p;
    const now = r.svc.view().own?.fingerprint;
    expect(await reason(r.svc.importOwn(back.pair, back.created, true))).toBe("revoked");
    const again = await ready({ secret: r.secret });
    expect(await reason(again.svc.importOwn(back.pair, back.created, true))).toBe("revoked");
    expect(again.svc.view().own?.fingerprint).toBe(now);
  });

  it("two replaceOwn() queued: one new key only", async () => {
    const r = await ready();
    await r.svc.createOwn();
    const old = toHex(r.svc.pair()!.publicKey);
    const a = r.svc.replaceOwn();
    const b = r.svc.replaceOwn();
    await pass(3);
    await Promise.all([a, b]);
    const now = toHex(r.svc.pair()!.publicKey);
    expect(now).not.toBe(old);
    expect(r.secret.seeds.size).toBe(2); // the first key and one replacement, not a third
  });

  it("revokes the old key under every callsign it was sent under, with the old pair and created, then sends", async () => {
    const r = await ready();
    await sentKey(r);
    r.node.call = "DK5EN-1";
    await sendOnce(r);
    const oldPair = r.svc.pair()!;
    const oldCreated = (await r.svc.exportOwn()).created;
    r.sent.length = 0;
    const p = r.svc.replaceOwn();
    await pass(2);
    await p;
    const frames = r.sent.map(bodyOf);
    expect(frames).toHaveLength(2); // revocation for DK5EN-1, then the new key for DK5EN-1; DK5EN-98 stays waiting
    expect(frames[0]).toEqual(buildKeyBody(oldPair, "DK5EN-1", oldCreated, true));
    expect(frames[1]).toEqual(buildKeyBody(r.svc.pair()!, "DK5EN-1", (await r.svc.exportOwn()).created));
    const v = r.svc.view();
    expect(v.unsent).toBe(false);
    r.node.call = NODE;
    expect(r.svc.view().unsent).toBe(true); // the revocation for DK5EN-98 waits
    expect(stored(r.secret).revoke.map((x) => x.call)).toEqual([NODE, "DK5EN-1"]); // the sent one until the node had its time
  });

  it("send failure does not undo the replacement; without canSign it is refused first", async () => {
    const r = await ready();
    await sentKey(r);
    const old = toHex(r.svc.pair()!.publicKey);
    r.node.canSign = false;
    expect(await reason(r.svc.replaceOwn())).toBe("not_available");
    expect(toHex(r.svc.pair()!.publicKey)).toBe(old);
    r.node.canSign = true;
    r.sendOk.v = false;
    await r.svc.replaceOwn();
    expect(toHex(r.svc.pair()!.publicKey)).not.toBe(old);
    expect(r.svc.view().unsent).toBe(true);
  });

  it("importOwn: same, exists, replace without node and without sending, keeps waiting revocations (max 8)", async () => {
    const r = await ready();
    const p1 = makeKeyPair();
    expect(await r.svc.importOwn(p1, 1_700_000_000, false)).toBe("stored");
    expect(await r.svc.importOwn(keyPairFromSeed(p1.seed), 1_700_000_000, false)).toBe("same");
    expect(await reason(r.svc.importOwn(makeKeyPair(), 1, false))).toBe("exists");
    r.node.canSign = false;
    let pair: KeyPair = p1;
    for (let i = 0; i < 10; i += 1) {
      r.node.call = `DL1A${i}`;
      r.node.canSign = true;
      if (i < 9) { const p = r.svc.sendOwn(); await pass(); await p; }
      r.node.canSign = false;
      pair = makeKeyPair();
      expect(await r.svc.importOwn(pair, 1_700_000_000 + i, true)).toBe("stored");
    }
    expect(r.sent).toHaveLength(9);
    const rev = stored(r.secret).revoke;
    expect(rev).toHaveLength(8);
    expect(rev[7]!.call).toBe("DL1A8");
    expect(toHex(r.svc.pair()!.publicKey)).toBe(toHex(pair.publicKey));
  });
});

describe("sendOwn", () => {
  it("needs canSign and a key", async () => {
    const r = await ready();
    expect(await reason(r.svc.sendOwn())).toBe("no_key");
    await r.svc.createOwn();
    r.node.canSign = false;
    expect(await reason(r.svc.sendOwn())).toBe("not_available");
    expect(r.sent).toHaveLength(0);
  });

  it("sends the key, stores sent when taken, once per hour", async () => {
    const r = await ready();
    await r.svc.createOwn();
    expect(r.svc.view().unsent).toBe(true);
    expect(r.svc.view().nextSendAt).toBeNull();
    await sendOnce(r);
    expect(r.sent).toHaveLength(1);
    expect(stored(r.secret).sent).toEqual([{ call: NODE, at: T0 }]);
    expect(r.svc.view().unsent).toBe(false);
    expect(r.svc.view().nextSendAt).toBe(T0 + HOUR);
    expect(await reason(r.svc.sendOwn())).toBe("too_often");
    expect(r.sent).toHaveLength(1);
    r.clock.t += HOUR;
    await sendOnce(r);
    expect(r.sent).toHaveLength(2);
  });

  it("a clock set back leaves no lock longer than one hour from now", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    r.clock.t -= 10 * HOUR;
    expect(r.svc.view().nextSendAt).toBe(r.clock.t + HOUR);
    r.clock.t += HOUR;
    await sendOnce(r);
    expect(r.sent).toHaveLength(2);
  });

  it("refused: reason 12 is too_often, others refused; the key stays unsent", async () => {
    const r = await ready();
    await r.svc.createOwn();
    for (const [code, want] of [[12, "too_often"], [10, "refused"]] as const) {
      const n = r.sent.length;
      const p = r.svc.sendOwn();
      const out = reason(p);
      await vi.advanceTimersByTimeAsync(10);
      expect(r.svc.onError(err(refOf(r.sent[n]!), code))).toBe(true);
      expect(await out).toBe(want);
    }
    expect(r.svc.view().unsent).toBe(true);
    expect(stored(r.secret).sent).toEqual([{ call: NODE, at: 0 }]); // it may be on air all the same
    try { const p = r.svc.sendOwn(); await vi.advanceTimersByTimeAsync(10); r.svc.onError(err(refOf(r.sent.at(-1)!), 12)); await p; } catch (e) { expect((e as KeyError).nodeReason).toBe(12); }
  });

  it("a revocation waits until taken, goes first and ignores the hour", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    r.sent.length = 0;
    r.secret.writeMode = "ok";
    const p0 = r.svc.replaceOwn();
    await pass(2);
    await p0;
    expect(r.sent).toHaveLength(2); // revocation, new key (same call, within the hour)
    // the new key was sent too; make the revocation wait again by refusing it
    const r2 = await ready();
    await r2.svc.createOwn();
    await sendOnce(r2);
    r2.sendOk.v = false;
    await r2.svc.replaceOwn();
    r2.sendOk.v = true;
    expect(r2.svc.view().nextSendAt).toBeNull();
    const p = r2.svc.sendOwn();
    const out = reason(p);
    await vi.advanceTimersByTimeAsync(10);
    r2.svc.onError(err(refOf(r2.sent.at(-1)!), 12));
    expect(await out).toBe("too_often");
    expect(stored(r2.secret).revoke).toHaveLength(1); // stays until taken
    const q = r2.svc.sendOwn();
    await pass(2);
    await q;
    expect(stored(r2.secret).revoke).toMatchObject([{ call: NODE }]); // until the node had its time
    expect(r2.svc.view().oldValidAt).toEqual([]);
    expect(r2.sent.slice(-2).map((f) => bodyOf(f)[0])).toEqual([1, 0]); // revoked flag first
  });

  it("a late ERROR takes the own key back (and tells the user); for a revocation it is put back", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    r.svc.onError(err(refOf(r.sent[0]!), 12));
    await flush();
    expect(stored(r.secret).sent).toEqual([{ call: NODE, at: 0 }]); // it may be on air all the same
    expect(r.notices).toEqual([12]);
    expect(r.svc.view().unsent).toBe(true);
    r.clock.t += HOUR;
    await sendOnce(r);
    r.sendOk.v = true;
    const p = r.svc.replaceOwn();
    await pass(2);
    await p;
    expect(r.svc.view().oldValidAt).toEqual([]);
    const revFrame = r.sent.find((f) => bodyOf(f)[0] === 1)!;
    r.svc.onError(err(refOf(revFrame), 12));
    await flush();
    expect(stored(r.secret).revoke).toHaveLength(1);
    expect(r.svc.view().oldValidAt).toEqual([NODE]);
    expect(r.notices).toEqual([12, "revocation 12"]);
  });

  it("noted as maybe on air before it goes: the next new key revokes it, whatever happened in between", async () => {
    const r = await ready();
    await r.svc.createOwn();
    const out = reason(r.svc.sendOwn());
    await vi.advanceTimersByTimeAsync(10);
    expect(stored(r.secret).sent).toEqual([{ call: NODE, at: 0 }]); // the app may end here
    const again = await ready({ secret: r.secret });
    const p = again.svc.replaceOwn();
    await pass(2);
    await p;
    expect(again.sent.map((f) => bodyOf(f)[0])).toEqual([1, 0]);
    await pass();
    await out;
  });

  it("a frame lost in the send queue does not count as sent", async () => {
    const r = await ready();
    await r.svc.createOwn();
    const out = reason(r.svc.sendOwn());
    await vi.advanceTimersByTimeAsync(10);
    r.svc.onLost(refOf(r.sent[0]!));
    expect(await out).toBe("link");
    expect(r.svc.view()).toMatchObject({ unsent: true, nextSendAt: null });
    await sendOnce(r);
    r.svc.onLost(refOf(r.sent[1]!)); // only known after the wait
    await flush();
    expect(r.svc.view()).toMatchObject({ unsent: true, nextSendAt: null });
  });

  it("a place that could not be read at the start is read again; the key is still there", async () => {
    const first = await ready();
    await first.svc.createOwn();
    first.secret.readFails = true;
    const r = await ready({ secret: first.secret });
    expect(r.svc.view()).toMatchObject({ storeOk: false, own: null });
    expect(await reason(r.svc.retryStore())).toBe("no_store");
    first.secret.readFails = false;
    await r.svc.retryStore();
    expect(r.svc.view()).toMatchObject({ storeOk: true, own: first.svc.view().own });
  });

  it("an imported key is revoked under the callsign of its file, also when it was never sent from here", async () => {
    const r = await ready();
    const pair = makeKeyPair();
    await r.svc.importOwn(pair, 1_700_000_000, false, NODE);
    const p = r.svc.replaceOwn();
    await pass(2);
    expect(await p).toBe(true);
    expect(r.sent.map((f) => bodyOf(f)[0])).toEqual([1, 0]);
    expect(toHex(bodyOf(r.sent[0]!).slice(5, 37))).toBe(toHex(pair.publicKey));
    // the same for a key that went to another device by export
    const x = await ready();
    await x.svc.createOwn();
    await x.svc.exportOwn();
    const q = x.svc.replaceOwn();
    await pass(2);
    await q;
    expect(x.sent.map((f) => bodyOf(f)[0])).toEqual([1, 0]);
  });

  it("a revocation stays stored until the node had 5 minutes for it; a lost link or the end of the app sends it again", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    const p = r.svc.replaceOwn();
    await pass(2);
    await p;
    expect(stored(r.secret).revoke).toHaveLength(1);
    expect(r.svc.view().oldValidAt).toEqual([]);
    const killed = await ready({ secret: Object.assign(new Secret(), { value: r.secret.value }) });
    expect(killed.svc.view()).toMatchObject({ oldValidAt: [NODE], unsent: true });
    r.svc.linkLost();
    await flush();
    expect(r.svc.view().oldValidAt).toEqual([NODE]);
    const n = r.sent.length;
    const again = r.svc.sendOwn();
    await pass(1);
    await again;
    expect(r.sent.slice(n).map((f) => bodyOf(f)[0])).toEqual([1]); // the new key itself went out less than an hour ago
    r.clock.t += HOUR; // the app slept: nobody listened to the node
    for (let i = 0; i < 300; i += 1) r.svc.tick();
    await flush();
    expect(stored(r.secret).revoke).toHaveLength(1);
    for (let i = 0; i < 31; i += 1) r.svc.tick();
    await flush();
    expect(stored(r.secret).revoke).toHaveLength(0);
  });

  it("our key declared invalid by another device: no signature, no export, no way back by import; a new key works", async () => {
    const r = await ready();
    const pair = makeKeyPair();
    await r.svc.importOwn(pair, 1_700_000_000, false, NODE);
    const rx = (call: string, p = pair) => ({ op: "keyRx" as const, sender: call, body: buildKeyBody(p, call, 1_700_000_000, true) });
    r.svc.onKey({ ...rx("DK5EN-7"), body: buildKeyBody(makeKeyPair(), "DK5EN-7", 1, true) });
    r.svc.onKey({ ...rx("DK5EN-7"), sender: "DK5EN-8" }); // signed for another callsign
    await flush();
    expect(r.svc.view().own?.revoked).toBe(false);
    r.svc.onKey(rx("DK5EN-7"));
    await flush();
    expect(r.svc.view().own?.revoked).toBe(true);
    expect(r.svc.signPair()).toBeNull();
    expect(await reason(r.svc.exportOwn())).toBe("revoked");
    expect(await reason(r.svc.sendOwn())).toBe("revoked");
    const p = r.svc.replaceOwn();
    await pass(3);
    await p;
    expect(r.svc.signPair()).not.toBeNull();
    expect(await reason(r.svc.importOwn(pair, 1_700_000_000, true))).toBe("revoked");
  });

  it("no own key yet: a key heard as invalid is not taken by import", async () => {
    const r = await ready();
    const pair = makeKeyPair();
    r.svc.onKey({ op: "keyRx", sender: "DK5EN-7", body: buildKeyBody(pair, "DK5EN-7", 1_700_000_000, true) });
    expect(await reason(r.svc.importOwn(pair, 1_700_000_000, false))).toBe("revoked");
  });

  it("the keys of the others could not be read at the start: read once more, the confirmation is back", async () => {
    const keys = new Keys();
    const pair = makeKeyPair();
    keys.rows.push({ call: "DL1ABC", body: buildKeyBody(pair, "DL1ABC", 1_700_000_000), heardAt: T0, confirmed: true });
    keys.failList = true;
    const r = await ready({ keys });
    for (let i = 0; i < 6; i += 1) r.svc.tick();
    await flush();
    expect(r.svc.view().known).toEqual([]);
    keys.failList = false;
    for (let i = 0; i < 6; i += 1) r.svc.tick();
    await flush();
    expect(r.svc.view().known.map((k) => k.confirmed)).toEqual([true]);
    expect(keys.rows).toHaveLength(1);
  });

  it("a revocation heard while the database did not answer is in it later, the key stays the confirmed one", async () => {
    const keys = new Keys();
    const pair = makeKeyPair();
    keys.rows.push({ call: "DL1ABC", body: buildKeyBody(pair, "DL1ABC", 1_700_000_000), heardAt: T0, confirmed: true });
    keys.failList = true;
    const r = await ready({ keys });
    const put = keys.put.bind(keys);
    keys.put = async () => { throw new Error("db"); };
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: buildKeyBody(pair, "DL1ABC", 1_700_000_000, true) });
    r.svc.onKey({ op: "keyRx", sender: "DL2XYZ", body: buildKeyBody(makeKeyPair(), "DL2XYZ", 1) });
    await flush();
    keys.put = put;
    keys.failList = false;
    for (let i = 0; i < 6; i += 1) r.svc.tick();
    await flush(); await flush();
    const again = await ready({ keys });
    expect(again.svc.view().known.map((k) => [k.call, k.confirmed, k.revoked])).toEqual([["DL1ABC", true, true], ["DL2XYZ", false, false]]);
  });

  it("own key declared invalid while the place of the keys cannot be written or read: no signature, written down later", async () => {
    const secret = new Secret();
    const r = await ready({ secret });
    const pair = makeKeyPair();
    await r.svc.importOwn(pair, 1_700_000_000, false, NODE);
    secret.writeMode = "false";
    r.svc.onKey({ op: "keyRx", sender: "DK5EN-7", body: buildKeyBody(pair, "DK5EN-7", 1_700_000_000, true) });
    await flush();
    expect(r.svc.signPair()).toBeNull();
    secret.writeMode = "ok";
    for (let i = 0; i < 12; i += 1) r.svc.tick();
    await flush();
    expect((await ready({ secret })).svc.signPair()).toBeNull();

    const locked = new Secret();
    const first = await ready({ secret: locked });
    await first.svc.importOwn(pair, 1_700_000_000, false, NODE);
    locked.readFails = true;
    const s = await ready({ secret: locked });
    s.svc.onKey({ op: "keyRx", sender: "DK5EN-7", body: buildKeyBody(pair, "DK5EN-7", 1_700_000_000, true) });
    locked.readFails = false;
    await s.svc.retryStore();
    expect(s.svc.view().own?.revoked).toBe(true);
    expect(s.svc.signPair()).toBeNull();
  });

  it("a link lost while the revocation is being noted as sent is not missed", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    const p = r.svc.replaceOwn();
    await vi.advanceTimersByTimeAsync(1499);
    const write = r.secret.write.bind(r.secret);
    let go: () => void = () => undefined;
    r.secret.write = async (v) => { await new Promise<void>((ok) => { go = ok; }); r.secret.write = write; return write(v); };
    await vi.advanceTimersByTimeAsync(1);
    r.svc.linkLost();
    go();
    await pass(2);
    await p;
    expect(r.svc.view().oldValidAt).toEqual([NODE]);
  });

  it("a key of another callsign: says where the old one is still valid", async () => {
    const r = await ready();
    await r.svc.importOwn(makeKeyPair(), 1_700_000_000, false, "DK5EN-1");
    const p = r.svc.replaceOwn();
    await pass(1);
    await p;
    expect(r.svc.view().oldValidAt).toEqual(["DK5EN-1"]);
  });

  it("a store that cannot be written is asked once a minute, not every second", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    const p = r.svc.replaceOwn();
    await pass(2);
    await p;
    r.secret.writeMode = "false";
    const n = r.secret.writes;
    for (let i = 0; i < 330 + 120; i += 1) { r.svc.tick(); await flush(); }
    expect(r.secret.writes - n).toBe(2);
  });

  it("the old key cannot come back once its revocation was handed over, even when nobody knows whether it went", async () => {
    const r = await ready();
    await r.svc.createOwn();
    await sendOnce(r);
    const old = await r.svc.exportOwn();
    const p = r.svc.replaceOwn();
    await vi.advanceTimersByTimeAsync(10);
    r.svc.linkLost();
    expect(await p).toBe(false);
    expect(await reason(r.svc.importOwn(old.pair, old.created, true))).toBe("revoked");
    expect(stored(r.secret).revoke).toHaveLength(1);
  });

  it("link lost while waiting: link, not counted as sent; send() false is link too", async () => {
    const r = await ready();
    await r.svc.createOwn();
    const p = r.svc.sendOwn();
    const out = reason(p);
    await vi.advanceTimersByTimeAsync(100);
    r.svc.linkLost();
    expect(await out).toBe("link");
    expect(r.svc.view().unsent).toBe(true);
    r.sendOk.v = false;
    expect(await reason(r.svc.sendOwn())).toBe("link");
    expect(r.svc.onError({ op: "error", operation: 0x08, ref: 1, reason: 6 })).toBe(false);
  });
});

function heard(call: string, pair = makeKeyPair(), created = 1_700_000_000, revoked = false): { pair: KeyPair; body: Uint8Array } {
  return { pair, body: buildKeyBody(pair, call, created, revoked) };
}

describe("heard keys", () => {
  it("new key: stored, learned, changed; same again: silent, one write per hour", async () => {
    const r = await ready();
    const k = heard("DL1ABC");
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    await flush();
    expect(r.keys.rows).toHaveLength(1);
    expect(r.learned.n).toBe(1);
    const events = r.views.length;
    expect(r.svc.view().known).toEqual([{ call: "DL1ABC", fingerprint: fingerprint(k.pair.publicKey), keyHex: toHex(k.pair.publicKey), created: 1_700_000_000, confirmed: false, revoked: false }]);
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    await flush();
    expect(r.views.length).toBe(events);
    expect(r.keys.puts).toBe(1);
    r.clock.t += HOUR;
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    await flush();
    expect(r.keys.puts).toBe(2);
    expect(r.learned.n).toBe(1);
  });

  it("a revocation replaces the stored body, carries the confirmed flag, tells trust", async () => {
    const r = await ready();
    const k = heard("DL1ABC");
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    await flush();
    await r.svc.confirm("DL1ABC", fingerprint(k.pair.publicKey).toUpperCase().replace(/ /g, ""));
    r.trust.length = 0;
    const rev = buildKeyBody(k.pair, "DL1ABC", 1_700_000_000, true);
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: rev });
    await flush();
    expect(r.keys.rows).toHaveLength(1);
    expect(r.keys.rows[0]!.body).toEqual(rev);
    expect(r.keys.rows[0]!.confirmed).toBe(true);
    expect(r.trust).toEqual(["DL1ABC"]);
    expect(r.svc.view().known[0]).toMatchObject({ revoked: true, confirmed: true });
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body }); // the old unrevoked body does not undo it
    await flush();
    expect(r.svc.view().known[0]!.revoked).toBe(true);
  });

  it("own callsign and hostile bodies leave no trace", async () => {
    const r = await ready();
    const before = r.views.length;
    const own = heard(NODE);
    r.svc.onKey({ op: "keyRx", sender: NODE.toLowerCase(), body: own.body });
    const weak = new Uint8Array(101);
    weak.set(makeKeyPair().publicKey.map(() => 0), 5);
    const bad = heard("DL1ABC").body.slice();
    bad[60] ^= 1;
    const wrongCall = heard("DL1XYZ").body;
    for (const [s, b] of [["DL1ABC", weak], ["DL1ABC", bad], ["DL1ABC", wrongCall], ["DL1ABC", bad.slice(1)], ["DL1ABC", new Uint8Array(0)]] as const) {
      r.svc.onKey({ op: "keyRx", sender: s, body: b });
    }
    await flush();
    expect(r.views.length).toBe(before);
    expect(r.keys.rows).toHaveLength(0);
    expect(r.keys.puts).toBe(0);
    expect(r.learned.n).toBe(0);
    expect(r.svc.view().known).toEqual([]);
    expect(r.book.knownKeys("DL1ABC")).toEqual([]);
  });

  it("keys the book drops are removed from the database and the view; known is sorted", async () => {
    const r = await ready();
    const first = heard("DL1ABC", makeKeyPair(), 10);
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: first.body });
    for (let i = 0; i < 4; i += 1) r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: heard("DL1ABC", makeKeyPair(), 20 + i).body });
    r.svc.onKey({ op: "keyRx", sender: "AA1AA", body: heard("AA1AA", makeKeyPair(), 99).body });
    await flush();
    expect(r.keys.rows.filter((x) => x.call === "DL1ABC")).toHaveLength(4);
    expect(r.svc.view().known.some((k) => k.created === 10)).toBe(false);
    const v = r.svc.view().known;
    expect(v.map((k) => k.call)).toEqual(["AA1AA", "DL1ABC", "DL1ABC", "DL1ABC", "DL1ABC"]);
    expect(v.slice(1).map((k) => k.created)).toEqual([20, 21, 22, 23]);
    expect(v.length).toBe(r.book.knownKeys("DL1ABC").length + r.book.knownKeys("AA1AA").length);
  });

  it("confirm: unknown, revoked, first unrevoked of equal fingerprints, unconfirm, remove", async () => {
    const r = await ready();
    const k = heard("DL1ABC");
    const gone = heard("DL1ABC", makeKeyPair(), 5, true);
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: gone.body });
    await flush();
    expect(await reason(r.svc.confirm("DL1ABC", "0000 0000 0000 0000"))).toBe("unknown_key");
    expect(await reason(r.svc.confirm("DL1ABC", fingerprint(gone.pair.publicKey)))).toBe("revoked");
    await r.svc.confirm("DL1ABC", fingerprint(k.pair.publicKey));
    expect(r.keys.rows.find((x) => x.confirmed)?.body).toEqual(k.body);
    expect(r.book.confirmedKey("DL1ABC")).toEqual(k.pair.publicKey);
    expect(r.trust).toEqual(["DL1ABC"]);
    await r.svc.unconfirm("DL1ABC");
    expect(r.book.confirmedKey("DL1ABC")).toBeNull();
    await r.svc.confirm("DL1ABC", fingerprint(k.pair.publicKey));
    await r.svc.remove("DL1ABC", fingerprint(k.pair.publicKey));
    expect(r.keys.rows).toHaveLength(1);
    expect(r.svc.view().known.map((x) => x.revoked)).toEqual([true]);
    expect(r.trust).toEqual(["DL1ABC", "DL1ABC", "DL1ABC", "DL1ABC"]);
  });
});

describe("load", () => {
  it("fills the book oldest first, confirms with the whole body (also revoked), removes bodies that fail", async () => {
    const keys = new Keys();
    const a = heard("DL1ABC", makeKeyPair(), 1, true);
    const b = heard("DL1ABC", makeKeyPair(), 2);
    const c = heard("DL1XYZ");
    const bad = c.body.slice();
    bad[70] ^= 1;
    keys.rows = [
      { call: "DL1ABC", body: a.body, heardAt: 1, confirmed: true },
      { call: "DL1ABC", body: b.body, heardAt: 2, confirmed: false },
      { call: "DL1XYZ", body: bad, heardAt: 3, confirmed: false },
    ];
    const r = await ready({ keys });
    expect(r.svc.view().ready).toBe(true);
    expect(r.svc.view().known.map((k) => [k.created, k.confirmed, k.revoked])).toEqual([[1, true, true], [2, false, false]]);
    expect(keys.rows).toHaveLength(2);
    expect(r.views.length).toBe(1);
  });

  it("frames before load finished are handled afterwards, in order, at most 50", async () => {
    const r = make();
    const ks = Array.from({ length: 55 }, (_, i) => heard(`DL${String(i).padStart(2, "0")}A`));
    for (const k of ks) r.svc.onKey({ op: "keyRx", sender: k.body.length ? `DL${String(ks.indexOf(k)).padStart(2, "0")}A` : "", body: k.body });
    expect(r.svc.view().ready).toBe(false);
    expect(r.svc.view().known).toEqual([]);
    await r.svc.load();
    expect(r.svc.view().known).toHaveLength(50);
    expect(r.learned.n).toBe(50);
    expect(r.keys.rows.map((x) => x.call)[0]).toBe("DL00A");
  });

  it("a failing database is logged and the book still works", async () => {
    const keys = new Keys();
    keys.failList = true;
    const r = await ready({ keys });
    expect(r.svc.view().ready).toBe(true);
    expect(r.logs.some((l) => l.startsWith("3 "))).toBe(true);
    const k = heard("DL1ABC");
    r.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    expect(r.svc.view().known).toHaveLength(1);
  });

  it("onKey never throws, even when callbacks do", async () => {
    const r = await ready();
    expect(() => r.svc.onKey({ op: "keyRx", sender: "", body: null as unknown as Uint8Array })).not.toThrow();
  });
});

describe("real Mc5Keys", () => {
  it("heard keys survive a restart together with the confirmation", async () => {
    const { db } = rig();
    const r1 = await ready({ keys: db.keys as unknown as Keys });
    const k = heard("DL1ABC");
    r1.svc.onKey({ op: "keyRx", sender: "DL1ABC", body: k.body });
    await vi.advanceTimersByTimeAsync(50);
    await r1.svc.confirm("DL1ABC", fingerprint(k.pair.publicKey));
    const r2 = await ready({ keys: db.keys as unknown as Keys });
    expect(r2.svc.view().known).toEqual([{ call: "DL1ABC", fingerprint: fingerprint(k.pair.publicKey), keyHex: toHex(k.pair.publicKey), created: 1_700_000_000, confirmed: true, revoked: false }]);
  });
});
