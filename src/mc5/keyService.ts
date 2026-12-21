// The own signature key and the keys heard by radio. The private key lives only in the SecretBackend (one JSON
// value) and never goes to logs, errors, events or the view. Changes of the own key run one after the other.
import { b64ToBytes, bytesToB64 } from "../DBservices/mc5/b64";
import type { Mc5Keys } from "../DBservices/mc5/keys";
import { Op, buildKeyTx } from "./link";
import { FLAG_REVOKED, KEY_BODY_BYTES, buildKeyBody, fingerprint, fromHex, keyPairFromSeed, makeKeyPair, parseKeyBody, toHex, verifyKeyBody } from "./proof";
import type { ProofBook } from "./proofBook";
import { reasonOf, safe } from "./sessionGuard";
import { Reason } from "./types";
import type { ErrorFrame, KeyBody, KeyInfo, KeyPair, KeyRxFrame } from "./types";

export const ACK_WAIT_MS = 1500; // wait for an ERROR after a KEY_TX; none means taken
const HOUR_MS = 3_600_000;
const MAX_REVOKE = 8;
const MAX_EARLY = 50;
const MAX_RECENT = 16;
const MAX_RETIRED = 64;
const LOAD_CHUNK = 25;
const KNOWN_AGAIN_TICKS = 5;
const DEAD_AGAIN_TICKS = 10;
const REVOKE_DONE_TICKS = 330; // seconds with the link up

export interface SecretBackend { read(): Promise<string | null>; write(value: string): Promise<boolean> }
// oldValidAt: callsigns under which a replaced key is not declared invalid on air yet; only the node with that callsign can
export interface KeysView { ready: boolean; storeOk: boolean; own: KeyInfo | null; unsent: boolean; oldValidAt: string[]; nextSendAt: number | null; known: KeyInfo[] }
export type KeyErrorReason = "not_ready" | "no_store" | "no_key" | "not_available" | "too_often" | "refused" | "exists" | "unknown_key" | "revoked" | "link";
export class KeyError extends Error {
  constructor(readonly reason: KeyErrorReason, readonly nodeReason = 0) {
    super(reason);
    this.name = "KeyError";
  }
}

export interface KeyServiceDeps {
  book: ProofBook; secret: SecretBackend;
  keys: Pick<Mc5Keys, "put" | "remove" | "setConfirmed" | "list">;
  now(): number;
  node(): { call: string; canSign: boolean };
  send(frame: Uint8Array): boolean;
  ref(): number;
  changed(v: KeysView): void;
  trustChanged(call: string): void;
  learned(): void;
  notice(kind: "key" | "revocation", reason: number): void;
  log(level: number, msg: string): void;
}

/** The state before load(). */
export const NO_KEYS: KeysView = { ready: false, storeOk: true, own: null, unsent: false, oldValidAt: [], nextSendAt: null, known: [] };

// sent: every callsign the key may be on air under, so each gets a revocation one day; at: last time it surely went, or 0
// at: when the node took it, 0: it still has to go. Kept until the node had the time to send it and said nothing.
interface Revocation { call: string; body: Uint8Array; at: number }
interface Own { pair: KeyPair; created: number; sent: Array<{ call: string; at: number }>; revoke: Revocation[]; retired: string[] }
// retired: own public keys a revocation was made for and handed to the node: they cannot come back
interface Recent { ref: number; call: string; pubHex: string; revoke: Uint8Array | null }

const intOk = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const slot = (call: string, pubHex: string): string => `${call}\u0000${pubHex}`;
const plain = (fp: string): string => fp.replace(/\s/g, "").toLowerCase();
const isRevoked = (k: KeyBody): boolean => (k.flags & FLAG_REVOKED) !== 0;
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

function encode(k: KeyBody): Uint8Array {
  const out = new Uint8Array(KEY_BODY_BYTES);
  out[0] = k.flags;
  new DataView(out.buffer).setUint32(1, k.created, false);
  out.set(k.publicKey, 5);
  out.set(k.signature, 37);
  return out;
}

function serialize(o: Own): string {
  return JSON.stringify({
    v: 1, seed: toHex(o.pair.seed), created: o.created,
    sent: o.sent.map((s) => ({ call: s.call, at: s.at })),
    revoke: o.revoke.map((r) => ({ call: r.call, body: bytesToB64(r.body) })),
    retired: o.retired,
  });
}

function parseOwn(text: string): Own | null {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (j.v !== 1 || typeof j.seed !== "string" || !/^[0-9a-f]{64}$/.test(j.seed) || !intOk(j.created)) return null;
    if (!Array.isArray(j.sent) || !Array.isArray(j.revoke)) return null;
    const sent = (j.sent as Array<Record<string, unknown>>).map((s) => {
      if (typeof s.call !== "string" || typeof s.at !== "number" || !Number.isFinite(s.at)) throw new Error("sent");
      return { call: s.call, at: s.at };
    });
    const revoke = (j.revoke as Array<Record<string, unknown>>).map((r) => {
      const body = typeof r.body === "string" ? b64ToBytes(r.body) : null;
      if (typeof r.call !== "string" || body === null || body.length !== KEY_BODY_BYTES) throw new Error("revoke");
      return { call: r.call, body, at: 0 }; // nobody knows whether the last run got it out: once more does no harm
    });
    const retired = Array.isArray(j.retired) ? j.retired.filter((x): x is string => typeof x === "string") : [];
    return { pair: keyPairFromSeed(fromHex(j.seed)), created: j.created, sent, revoke, retired };
  } catch {
    return null;
  }
}

export class KeyService {
  private own: Own | null = null;
  private ready = false;
  private storeOk = true;
  private chain: Promise<unknown> = Promise.resolve(); // changes of the own key
  private dbq: Promise<unknown> = Promise.resolve(); // writes of heard keys
  private early: KeyRxFrame[] = [];
  private readonly calls = new Set<string>();
  private readonly hidden = new Set<string>(); // removed by the user, not shown any more
  private readonly lastPut = new Map<string, number>();
  private recent: Recent[] = [];
  private readonly dead = new Set<string>(); // own public keys heard as declared invalid
  private deadWait = 0;
  private knownAgain = 0; // seconds until the keys of the others are read once more; 0: not needed
  private quiet = 0; // seconds since the last revocation was handed over or the link was lost
  private wait: { ref: number; fail(e: KeyError): void } | null = null;

  constructor(private readonly d: KeyServiceDeps) {}

  // ---- view

  private visible(call: string): KeyBody[] {
    return this.d.book.knownKeys(call).filter((k) => !this.hidden.has(slot(call, toHex(k.publicKey))));
  }

  private info(call: string, k: KeyBody, confirmedHex: string | null): KeyInfo {
    return { call, fingerprint: fingerprint(k.publicKey), keyHex: toHex(k.publicKey), created: k.created, confirmed: confirmedHex === toHex(k.publicKey), revoked: isRevoked(k) };
  }

  private lockEnd(call: string): number | null {
    const s = this.own?.sent.find((x) => x.call === call);
    if (s === undefined || s.at === 0) return null;
    s.at = Math.min(s.at, this.d.now()); // a clock set back must not lock for more than an hour from now
    return s.at + HOUR_MS;
  }

  view(): KeysView {
    const node = this.d.node();
    const o = this.own;
    const waiting = o !== null && o.revoke.some((r) => r.call === node.call && r.at === 0);
    const end = this.lockEnd(node.call);
    const known: KeyInfo[] = [];
    for (const call of Array.from(this.calls)) {
      const ks = this.visible(call);
      if (ks.length === 0) { this.calls.delete(call); continue; }
      const conf = this.d.book.confirmedKey(call);
      for (const k of ks) known.push(this.info(call, k, conf === null ? null : toHex(conf)));
    }
    known.sort((a, b) => (a.call < b.call ? -1 : a.call > b.call ? 1 : a.created - b.created));
    return {
      ready: this.ready, storeOk: this.storeOk,
      own: o === null ? null : { call: node.call, fingerprint: fingerprint(o.pair.publicKey), keyHex: toHex(o.pair.publicKey), created: o.created, confirmed: false, revoked: this.ownRevoked() },
      unsent: o !== null && node.call !== "" && (waiting || !o.sent.some((s) => s.call === node.call && s.at > 0)),
      oldValidAt: o === null ? [] : Array.from(new Set(o.revoke.filter((r) => r.at === 0).map((r) => r.call))),
      nextSendAt: o === null || waiting || end === null || end <= this.d.now() ? null : end,
      known,
    };
  }

  /** For signing; null also when the key was declared invalid. */
  signPair(): KeyPair | null { return this.ownRevoked() ? null : this.pair(); }

  pair(): KeyPair | null { return this.own === null ? null : { seed: this.own.pair.seed.slice(), publicKey: this.own.pair.publicKey.slice() }; }

  private emit(): void { safe(this.d.log, "keys changed", () => this.d.changed(this.view())); }
  private hook(what: string, fn: () => void): void { safe(this.d.log, what, fn); }

  private dbTask<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.dbq.then(fn);
    this.dbq = r.then(() => undefined, () => undefined);
    return r;
  }

  private dbLoud(what: string, fn: () => Promise<unknown>): void {
    this.dbTask(fn).catch((e: unknown) => this.d.log(4, `${what} failed: ${reasonOf(e)}`));
  }

  private async dropPub(call: string, pub: Uint8Array): Promise<void> {
    for (const r of await this.d.keys.list(call)) if (sameBytes(r.body.subarray(5, 37), pub)) await this.d.keys.remove(call, r.body);
  }

  private takeDropped(): void {
    for (const k of this.d.book.takeDroppedKeys()) this.dbLoud("drop key", () => this.dropPub(k.call, k.publicKey));
  }

  // ---- load and radio

  async load(): Promise<void> {
    try {
      await this.readOwn();
      try {
        await this.loadKnown(true);
      } catch (e) {
        this.d.log(3, `load keys failed: ${reasonOf(e)}`);
        this.knownAgain = KNOWN_AGAIN_TICKS;
      }
    } catch (e) {
      this.d.log(3, `load failed: ${reasonOf(e)}`);
    }
    this.findDead();
    this.ready = true;
    this.emit();
    const early = this.early;
    this.early = [];
    for (const f of early) this.onKey(f);
  }

  /** `clean`: what the book does not take leaves the database (not in a later try: the book may be full of keys heard since). */
  private async loadKnown(clean: boolean): Promise<void> {
    let n = 0;
    for (const r of await this.d.keys.list()) {
      n += 1;
      if (n % LOAD_CHUNK === 0) await new Promise<void>((go) => { setTimeout(go, 0); }); // each key is verified: the screen must not freeze
      const slotKey = slot(r.call, toHex(r.body.subarray(5, 37)));
      let ok = false;
      try {
        ok = this.d.book.addKey(r.call, r.body);
        if (ok && r.confirmed) this.d.book.confirmKey(r.call, parseKeyBody(r.body));
      } catch { ok = false; }
      if (ok) { this.calls.add(r.call); this.lastPut.set(slotKey, r.heardAt); }
      else if (clean) await this.d.keys.remove(r.call, r.body);
    }
    for (const k of this.d.book.takeDroppedKeys()) await this.dropPub(k.call, k.publicKey);
  }

  /** What was heard while the database did not answer: new keys, and above all revocations of keys it has as valid. */
  private async writeHeard(): Promise<void> {
    const rows = await this.d.keys.list();
    for (const call of Array.from(this.calls)) {
      const conf = this.d.book.confirmedKey(call);
      for (const k of this.visible(call)) {
        const old = rows.filter((r) => r.call === call && sameBytes(r.body.subarray(5, 37), k.publicKey));
        if (old.some((r) => isRevoked(parseKeyBody(r.body)) === isRevoked(k))) continue;
        const body = encode(k);
        await this.d.keys.put(call, body, this.lastPut.get(slot(call, toHex(k.publicKey))) ?? this.d.now());
        if (conf !== null && sameBytes(conf, k.publicKey)) await this.d.keys.setConfirmed(call, body, true);
        for (const r of old) await this.d.keys.remove(call, r.body);
      }
    }
  }

  /** The database did not answer at the start: without the confirmed keys a foreign signature would look harmless. */
  private knownOnceMore(): void {
    if (this.knownAgain === 0) return;
    this.knownAgain -= 1;
    if (this.knownAgain > 0) return;
    this.dbTask(async () => { await this.loadKnown(false); await this.writeHeard(); }).then(
      () => { this.findDead(); this.emit(); this.hook("learned", () => this.d.learned()); },
      (e: unknown) => { this.knownAgain = KNOWN_AGAIN_TICKS; this.d.log(3, `load keys failed: ${reasonOf(e)}`); });
  }

  onKey(f: KeyRxFrame): void {
    try {
      if (!this.ready) {
        if (this.early.length < MAX_EARLY) this.early.push(f);
        return;
      }
      this.handle(f);
    } catch (e) {
      this.d.log(4, `key frame failed: ${reasonOf(e)}`);
    }
  }

  /** Another device with the same key (McApp) has declared it invalid: nothing is signed with it any more. */
  private ownDeclaredInvalid(call: string, key: KeyBody, hex: string): void {
    if (this.own === null || toHex(this.own.pair.publicKey) !== hex || !isRevoked(key) || this.ownRevoked() || !verifyKeyBody(call, key)) return;
    this.dead.add(hex); // from now on, whatever the store does
    this.keepDead();
    this.emit();
  }

  private ownRevoked(): boolean {
    const hex = this.own === null ? "" : toHex(this.own.pair.publicKey);
    return this.own !== null && (this.dead.has(hex) || this.own.retired.includes(hex));
  }

  /** The heard keys say that our own one is invalid, but the place of the own key does not know it yet. */
  private findDead(): void {
    if (this.own === null) return;
    const hex = toHex(this.own.pair.publicKey);
    for (const c of Array.from(this.calls)) if (this.d.book.knownKeys(c).some((k) => isRevoked(k) && toHex(k.publicKey) === hex)) this.dead.add(hex);
  }

  /** Written down until it worked: after a restart nobody may hear the revocation again. */
  private keepDead(): void {
    const hex = this.own === null ? "" : toHex(this.own.pair.publicKey);
    if (!this.storeOk || !this.dead.has(hex) || this.own?.retired.includes(hex) !== false) return;
    if (this.deadWait > 0) { this.deadWait -= 1; return; }
    this.deadWait = DEAD_AGAIN_TICKS;
    this.serial(async () => {
      const o = this.own;
      if (o !== null && toHex(o.pair.publicKey) === hex && !o.retired.includes(hex)) await this.commit({ ...o, retired: [...o.retired, hex].slice(-MAX_RETIRED) });
    }).catch((x: unknown) => this.d.log(4, `revocation of the own key not kept: ${reasonOf(x)}`));
  }

  private handle(f: KeyRxFrame): void {
    const call = f.sender;
    const parsed = parseKeyBody(f.body);
    this.ownDeclaredInvalid(call, parsed, toHex(parsed.publicKey));
    if (call.toUpperCase() === this.d.node().call.toUpperCase()) return;
    const hex = toHex(parsed.publicKey);
    const key = slot(call, hex);
    const book = this.d.book;
    const before = this.visible(call).find((k) => toHex(k.publicKey) === hex);
    const wasConf = book.confirmedKey(call);
    const wasConfirmed = wasConf !== null && toHex(wasConf) === hex;
    if (!book.addKey(call, f.body)) return;
    this.hidden.delete(key);
    this.calls.add(call);
    const after = book.knownKeys(call).find((k) => toHex(k.publicKey) === hex);
    this.takeDropped();
    if (after === undefined) { this.emit(); return; }
    const body = encode(after);
    const now = this.d.now();
    if (before === undefined) {
      this.lastPut.set(key, now);
      this.dbLoud("store key", () => this.d.keys.put(call, body, now));
      this.emit();
      this.hook("learned", () => this.d.learned());
    } else if (isRevoked(after) && !isRevoked(before)) {
      this.lastPut.set(key, now);
      this.dbLoud("store revocation", async () => {
        await this.d.keys.put(call, body, now);
        if (wasConfirmed) await this.d.keys.setConfirmed(call, body, true);
        await this.d.keys.remove(call, encode(before));
      });
      this.emit();
      this.hook("trust", () => this.d.trustChanged(call));
    } else if (now - (this.lastPut.get(key) ?? 0) >= HOUR_MS) {
      this.lastPut.set(key, now);
      this.dbLoud("touch key", () => this.d.keys.put(call, body, now));
    }
  }

  // ---- heard keys: user decisions

  private pick(call: string, fp: string): KeyBody {
    if (!this.ready) throw new KeyError("not_ready");
    const same = this.visible(call).filter((k) => plain(fingerprint(k.publicKey)) === plain(fp));
    const k = same.find((x) => !isRevoked(x)) ?? same[0];
    if (k === undefined) throw new KeyError("unknown_key");
    return k;
  }

  private async dbOrThrow<T>(fn: () => Promise<T>): Promise<T> {
    try { return await this.dbTask(fn); } catch (e) { this.d.log(3, `database failed: ${reasonOf(e)}`); throw new KeyError("no_store"); }
  }

  async confirm(call: string, fp: string): Promise<void> {
    const k = this.pick(call, fp);
    if (isRevoked(k)) throw new KeyError("revoked");
    const body = encode(k);
    await this.dbOrThrow(async () => {
      if (!(await this.d.keys.put(call, body, this.d.now())) || !(await this.d.keys.setConfirmed(call, body, true))) throw new Error("no row");
    });
    this.d.book.confirmKey(call, k);
    this.emit();
    this.hook("trust", () => this.d.trustChanged(call));
  }

  async unconfirm(call: string): Promise<void> {
    if (!this.ready) throw new KeyError("not_ready");
    const pub = this.d.book.confirmedKey(call);
    if (pub === null) return;
    const k = this.d.book.knownKeys(call).find((x) => sameBytes(x.publicKey, pub));
    if (k !== undefined) await this.dbOrThrow(() => this.d.keys.setConfirmed(call, encode(k), false));
    this.d.book.unconfirmKey(call);
    this.emit();
    this.hook("trust", () => this.d.trustChanged(call));
  }

  async remove(call: string, fp: string): Promise<void> {
    const k = this.pick(call, fp);
    const conf = this.d.book.confirmedKey(call);
    if (conf !== null && sameBytes(conf, k.publicKey)) await this.unconfirm(call);
    await this.dbOrThrow(() => this.dropPub(call, k.publicKey));
    this.hidden.add(slot(call, toHex(k.publicKey))); // the book keeps it to check proofs; heard again it is a new key
    this.lastPut.delete(slot(call, toHex(k.publicKey)));
    this.emit();
  }

  // ---- own key

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.chain.then(fn);
    this.chain = r.then(() => undefined, () => undefined);
    return r;
  }

  private check(): void {
    if (!this.ready) throw new KeyError("not_ready");
    if (!this.storeOk) throw new KeyError("no_store");
  }

  private async commit(next: Own): Promise<void> {
    let ok = false;
    try { ok = await this.d.secret.write(serialize(next)); } catch { ok = false; }
    if (!ok) throw new KeyError("no_store");
    this.own = next;
    this.emit();
  }

  /** `next` takes over; the old key is revoked under every callsign it was sent under. */
  private swapped(pair: KeyPair, created: number, sent: Own["sent"] = []): Own {
    const old = this.own;
    const revoke = old === null ? [] : [
      ...old.revoke,
      ...old.sent.map((s) => ({ call: s.call, body: buildKeyBody(old.pair, s.call, old.created, true), at: 0 })),
    ];
    // a key that comes back by import: its own revocation that still waits must not go out
    const others = revoke.filter((r) => !sameBytes(r.body.subarray(5, 37), pair.publicKey));
    return { pair, created, sent, revoke: others.slice(-MAX_REVOKE), retired: old?.retired ?? [] };
  }

  private nowSeconds(): number { return Math.floor(this.d.now() / 1000); }

  createOwn(): Promise<void> {
    return this.serial(async () => {
      this.check();
      if (this.own !== null) throw new KeyError("exists");
      await this.commit({ pair: makeKeyPair(), created: this.nowSeconds(), sent: [], revoke: [], retired: [] });
    });
  }

  /** false: the new key is there, but it or the revocation of the old one did not go out yet (view: unsent, oldValidAt). */
  replaceOwn(): Promise<boolean> {
    const target = this.own === null ? null : toHex(this.own.pair.publicKey);
    return this.serial(async () => {
      this.check();
      if (!this.d.node().canSign) throw new KeyError("not_available");
      if (this.own === null || target === null) throw new KeyError("no_key");
      if (toHex(this.own.pair.publicKey) !== target) return true; // an earlier call has replaced it already
      await this.commit(this.swapped(makeKeyPair(), this.nowSeconds()));
      try { await this.sendNow(); return true; } catch (e) { this.d.log(4, `send after replace failed: ${reasonOf(e)}`); return false; }
    });
  }

  /** `call`: the callsign in the key file: the key may be on air under it, sent by the other device. */
  importOwn(pair: KeyPair, created: number, replace: boolean, call = ""): Promise<"same" | "stored"> {
    return this.serial(async () => {
      this.check();
      const p = keyPairFromSeed(pair.seed);
      if (!intOk(created) || created > 0xffffffff) throw new KeyError("no_key");
      const hex = toHex(p.publicKey);
      // declared invalid, by us or by the other device with this key: every receiver would show "wrong key"
      const heard = Array.from(this.calls).some((c) => this.d.book.knownKeys(c).some((k) => isRevoked(k) && toHex(k.publicKey) === hex));
      if (heard || (this.own !== null && this.own.retired.includes(hex))) throw new KeyError("revoked");
      if (this.own !== null) {
        if (sameBytes(this.own.pair.publicKey, p.publicKey)) return "same";
        if (!replace) throw new KeyError("exists");
      }
      await this.commit(this.swapped(p, created, call === "" ? [] : [{ call, at: 0 }]));
      return "stored";
    });
  }

  /** The other device may send the key: the callsign is noted, so a new key revokes this one under it. */
  exportOwn(): Promise<{ pair: KeyPair; created: number; call: string }> {
    return this.serial(async () => {
      const out = this.exported();
      const o = this.own as Own;
      if (!o.sent.some((s) => s.call === out.call)) await this.commit({ ...o, sent: [...o.sent, { call: out.call, at: 0 }] });
      return out;
    });
  }

  private exported(): { pair: KeyPair; created: number; call: string } {
    if (!this.storeOk) throw new KeyError("no_store");
    if (this.own === null) throw new KeyError("no_key");
    if (this.ownRevoked()) throw new KeyError("revoked");
    const call = this.d.node().call || (this.own.sent[this.own.sent.length - 1]?.call ?? ""); // also without a node
    if (call === "") throw new KeyError("not_available");
    return { pair: this.pair() as KeyPair, created: this.own.created, call };
  }

  sendOwn(): Promise<void> { return this.serial(() => this.sendNow()); }

  private transmit(frame: Uint8Array, ref: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (!this.d.send(frame)) { reject(new KeyError("link")); return; }
      const timer = setTimeout(() => { this.wait = null; resolve(); }, ACK_WAIT_MS);
      this.wait = { ref, fail: (e) => { clearTimeout(timer); this.wait = null; reject(e); } };
    });
  }

  private remember(r: Recent): void { this.recent = [...this.recent, r].slice(-MAX_RECENT); }

  private async sendNow(): Promise<void> {
    this.check();
    const node = this.d.node();
    if (!node.canSign) throw new KeyError("not_available");
    if (this.own === null) throw new KeyError("no_key");
    if (this.ownRevoked()) throw new KeyError("revoked");
    const call = node.call;
    const hasRevoke = this.own.revoke.some((r) => r.call === call && r.at === 0);
    const end = this.lockEnd(call);
    const locked = end !== null && end > this.d.now();
    if (!hasRevoke && locked) throw new KeyError("too_often");
    for (;;) {
      const rev = this.own.revoke.find((r) => r.call === call && r.at === 0);
      if (rev === undefined) break;
      const ref = this.d.ref();
      const dead = toHex(rev.body.subarray(5, 37)); // before it goes: it may be on air whatever comes back
      if (!this.own.retired.includes(dead)) await this.commit({ ...this.own, retired: [...this.own.retired, dead].slice(-MAX_RETIRED) });
      await this.transmit(buildKeyTx(ref, rev.body), ref);
      this.remember({ ref, call, pubHex: "", revoke: rev.body });
      await this.stamp(rev.body, call, this.d.now());
    }
    if (locked) return; // the new key went out less than an hour ago, only the revocation was missing
    // noted before it goes: after a lost link or the end of the app nobody knows whether it went on air
    if (!this.own.sent.some((s) => s.call === call)) await this.commit({ ...this.own, sent: [...this.own.sent, { call, at: 0 }] });
    const o = this.own;
    const ref = this.d.ref();
    await this.transmit(buildKeyTx(ref, buildKeyBody(o.pair, call, o.created)), ref);
    this.remember({ ref, call, pubHex: toHex(o.pair.publicKey), revoke: null });
    await this.commit({ ...o, sent: [...o.sent.filter((s) => s.call !== call), { call, at: this.d.now() }] });
  }

  private async stamp(body: Uint8Array, call: string, at: number): Promise<void> {
    const o = this.own;
    if (o === null) return;
    this.quiet = 0;
    await this.commit({ ...o, revoke: o.revoke.map((r) => (r.call === call && sameBytes(r.body, body) ? { ...r, at } : r)) });
  }

  /** Every second. The node waits up to 5 minutes for a gap on the channel and says when it drops a frame, but only while the
   *  link is up: after that time a revocation without a complaint is done. */
  tick(): void {
    this.knownOnceMore();
    this.keepDead();
    if (this.own === null || !this.own.revoke.some((r) => r.at > 0)) return;
    this.quiet += 1; // counted, not read from a clock: an app that slept heard no complaint
    if (this.quiet <= REVOKE_DONE_TICKS) return;
    this.quiet = REVOKE_DONE_TICKS - 60; // if the store fails: again in a minute
    this.serial(async () => {
      const o = this.own;
      if (o !== null && this.quiet > 0) await this.commit({ ...o, revoke: o.revoke.filter((r) => r.at === 0) });
    }).catch((x: unknown) => this.d.log(4, `revocation not cleared: ${reasonOf(x)}`));
  }

  onError(f: ErrorFrame): boolean {
    if (f.operation !== Op.keyTx) return false;
    try {
      const e = f.reason === Reason.tooOften ? new KeyError("too_often", f.reason) : new KeyError("refused", f.reason);
      if (this.wait !== null && this.wait.ref === f.ref) { this.wait.fail(e); return true; }
      this.late(f.ref, f.reason);
    } catch (e) {
      this.d.log(4, `error frame failed: ${reasonOf(e)}`);
    }
    return true;
  }

  private late(ref: number, reason: number): void {
    const r = this.recent.find((x) => x.ref === ref);
    if (r === undefined) return;
    this.recent = this.recent.filter((x) => x !== r);
    this.serial(() => this.takeBack(r, reason)).catch((x: unknown) => this.d.log(4, `late error failed: ${reasonOf(x)}`));
  }

  private async takeBack(r: Recent, reason: number): Promise<void> {
    const o = this.own;
    if (o === null) return;
    if (r.revoke !== null) {
      const body = r.revoke;
      if (!o.revoke.some((x) => x.call === r.call && sameBytes(x.body, body))) {
        await this.commit({ ...o, revoke: [...o.revoke, { call: r.call, body, at: 0 }].slice(-MAX_REVOKE) });
      } else await this.stamp(body, r.call, 0);
      this.hook("notice", () => this.d.notice("revocation", reason));
      return;
    }
    if (toHex(o.pair.publicKey) !== r.pubHex) return;
    await this.commit({ ...o, sent: o.sent.map((s) => (s.call === r.call ? { call: s.call, at: 0 } : s)) });
    this.hook("notice", () => this.d.notice("key", reason));
  }

  /** A frame that did not (or not surely) reach the node. */
  onLost(ref: number): void {
    if (this.wait !== null && this.wait.ref === ref) { this.wait.fail(new KeyError("link")); return; }
    this.late(ref, 0);
  }

  /** The place of the private key could not be read at the start: once more. */
  retryStore(): Promise<void> {
    return this.serial(async () => {
      if (!this.ready) throw new KeyError("not_ready");
      if (this.storeOk) return;
      await this.readOwn();
      this.findDead();
      this.emit();
      if (!this.storeOk) throw new KeyError("no_store");
    });
  }

  private async readOwn(): Promise<void> {
    try {
      const text = await this.d.secret.read();
      this.own = text === null ? null : parseOwn(text);
      this.storeOk = text === null || this.own !== null;
    } catch {
      this.storeOk = false;
    }
  }

  linkLost(): void {
    this.wait?.fail(new KeyError("link"));
    // the node cannot tell any more whether a revocation went out: it goes once more
    this.quiet = 0;
    this.serial(async () => { // looked at in the chain: the stamp may be on its way to the store
      const o = this.own;
      if (o !== null && o.revoke.some((r) => r.at > 0)) await this.commit({ ...o, revoke: o.revoke.map((r) => ({ ...r, at: 0 })) });
    }).catch((x: unknown) => this.d.log(4, `revocation not kept: ${reasonOf(x)}`));
  }
}
