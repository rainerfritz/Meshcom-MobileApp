// In-memory book of recent messages, recent proofs and known keys (docs/mc5/mc5-app-api.md, "EMCOM signature").
// Nothing is persisted. A proof and its message may arrive in either order: the state is worked out on request.
// Keys are stored and compared by their full public key; the 32 bit key number only finds candidates.
import {
  FLAG_REVOKED, HASH_BYTES, ProofError, callBytes, keyNumber, maskId, parseKeyBody, parseProofBody, toHex, verifyKeyBody, verifyProof,
} from "./proof";
import type { KeyBody, Proof, ProofStateName, ProofItem } from "./types";

export const WINDOW_SECONDS = 30 * 60;
export const MAX_PROOFS = 100;
export const MAX_UNCONFIRMED_PER_CALL = 10; // held proofs of one callsign that are not from its confirmed key
export const MAX_MESSAGES = 500;
export const MAX_KEYS_PER_CALL = 4; // as in McApp (service_keys.py)
export const MAX_KEYS = 500;

export interface ProofState { state: ProofStateName; old: boolean; keyNumberHex: string; publicKeyHex: string }
/** A key the book let go to make room for a new one. */
export interface DroppedKey { call: string; publicKey: Uint8Array }

interface Known {
  key: KeyBody; pubHex: string; numberHex: string; revoked: boolean; seq: number;
  trusted: boolean; // the user has confirmed it at some time
}
interface Held {
  call: string; proof: Proof; numberHex: string; received: number; old: boolean;
  messages: string[]; // the slots of the messages it names
  checked: Map<string, boolean>; // public key hex -> does this key verify the proof
}
interface Msg { received: number }

type Verdict = ProofStateName | "old";
// Best first: a valid proof of the confirmed key always wins, then the warning, then the rest.
const RANK: readonly Verdict[] = ["confirmed", "wrong_key", "signed_unknown", "old", "not_signed"];

// What a held proof is worth when room is needed, the points add up: junk that names no message goes
// first, a fresh proof of the confirmed key last.
const WORTH_KNOWN_KEY = 1;
const WORTH_NAMES_MESSAGE = 2;
const WORTH_CONFIRMED_KEY = 4;

function needHash(hash: unknown): Uint8Array {
  if (!(hash instanceof Uint8Array) || hash.length !== HASH_BYTES) throw new ProofError(`message hash must be ${HASH_BYTES} bytes`);
  return hash;
}

export class ProofBook {
  private readonly messages = new Map<string, Msg>(); // insertion order = arrival order
  private readonly proofs = new Map<string, Held>();
  private readonly keys = new Map<string, Map<string, Known>>(); // call -> public key hex -> key
  private readonly confirmed = new Map<string, string>(); // call -> public key hex
  private readonly dropped = new Map<string, DroppedKey>();
  private seq = 0;

  /**
   * `utc` returns UTC seconds and decides only whether a proof is old. `steady` returns seconds of a clock
   * that nobody sets (performance.now() / 1000) and decides when an entry expires.
   */
  constructor(
    private readonly utc: () => number,
    private readonly steady: () => number = utc,
  ) {}

  private expire(): number {
    const now = this.steady();
    for (const book of [this.messages, this.proofs] as Array<Map<string, { received: number }>>) {
      for (const [slot, entry] of Array.from(book.entries())) {
        if (now - entry.received <= WINDOW_SECONDS) break;
        book.delete(slot);
      }
    }
    return now;
  }

  // keys

  /**
   * Take a key body heard by radio or loaded from storage. False (nothing kept) when the self-signature
   * is wrong, or when the callsign (4) or the book (500) is full of keys that must stay: a key the user has
   * confirmed stays, any other key makes room, oldest first (see `takeDroppedKeys`); only when there is none,
   * a key that was confirmed once, is revoked and is not the current one goes. A revoked
   * key the user never confirmed is no exception: anybody can make and revoke keys for a callsign and would lock it that way.
   * Two keys of one callsign may share their 32 bit number: both are kept. A revocation sticks.
   * Held proofs that no key of the callsign verifies any more are dropped.
   */
  addKey(call: string, body: Uint8Array): boolean {
    return this.learn(call, parseKeyBody(body));
  }

  private learn(call: string, key: KeyBody): boolean {
    if (!verifyKeyBody(call, key)) return false;
    const pubHex = toHex(key.publicKey);
    const revoked = (key.flags & FLAG_REVOKED) !== 0;
    const mine = this.keys.get(call);
    const old = mine?.get(pubHex);
    if (old !== undefined) {
      if (revoked && !old.revoked) {
        old.revoked = true;
        old.key = key; // what knownKeys hands out for storage must carry the revocation
      }
    } else {
      const victims = this.makeRoom(call);
      if (victims === null) return false;
      for (const v of victims) this.forget(v.call, v.pubHex);
      let known = this.keys.get(call);
      if (known === undefined) {
        known = new Map();
        this.keys.set(call, known);
      }
      known.set(pubHex, { key, pubHex, numberHex: toHex(keyNumber(key.publicKey)), revoked, seq: this.seq++, trusted: false });
      this.dropped.delete(`${call}\u0000${pubHex}`);
    }
    for (const [slot, held] of Array.from(this.proofs.entries())) {
      if (held.call === call && this.candidates(held).length > 0 && this.signer(held) === null) this.proofs.delete(slot);
    }
    return true;
  }

  /** Keys to give up for a new key of `call`, or null if that is not possible. */
  private makeRoom(call: string): Array<{ call: string; pubHex: string }> | null {
    const victims: Array<{ call: string; pubHex: string }> = [];
    const oldest = (only: string | null): { call: string; pubHex: string } | null => {
      let best: { call: string; pubHex: string; seq: number; spent: boolean } | null = null;
      for (const [c, known] of this.keys) {
        if (only !== null && c !== only) continue;
        for (const k of known.values()) {
          const taken = victims.some((v) => v.call === c && v.pubHex === k.pubHex);
          if (taken || this.confirmed.get(c) === k.pubHex || (k.trusted && !k.revoked)) continue;
          const spent = k.trusted; // revoked and not the current one: the last resort
          if (best === null || (best.spent && !spent) || (best.spent === spent && k.seq < best.seq)) {
            best = { call: c, pubHex: k.pubHex, seq: k.seq, spent };
          }
        }
      }
      return best;
    };
    if ((this.keys.get(call)?.size ?? 0) >= MAX_KEYS_PER_CALL) {
      const v = oldest(call);
      if (v === null) return null;
      victims.push(v);
    }
    let total = 0;
    for (const known of this.keys.values()) total += known.size;
    if (total - victims.length >= MAX_KEYS) {
      const v = oldest(null);
      if (v === null) return null;
      victims.push(v);
    }
    return victims;
  }

  private forget(call: string, pubHex: string): void {
    const known = this.keys.get(call);
    const k = known?.get(pubHex);
    if (known === undefined || k === undefined) return;
    known.delete(pubHex);
    if (known.size === 0) this.keys.delete(call);
    this.dropped.set(`${call}\u0000${pubHex}`, { call, publicKey: k.key.publicKey.slice() });
    if (this.dropped.size > MAX_KEYS) this.dropOldest(this.dropped);
  }

  /** Keys the book gave up since the last call (to make room for new ones). The caller forgets them too. */
  takeDroppedKeys(): DroppedKey[] {
    const out = Array.from(this.dropped.values());
    this.dropped.clear();
    return out;
  }

  /**
   * The user compared the fingerprint: this is now the confirmed key of `call`. Give the whole key body that
   * was on the screen: other keys may have pushed it out meanwhile. A bare public key must be in the book.
   */
  confirmKey(call: string, shown: Uint8Array | KeyBody): void {
    callBytes(call);
    const publicKey = shown instanceof Uint8Array ? shown : shown.publicKey;
    if (!(publicKey instanceof Uint8Array)) throw new ProofError("public key must be bytes");
    const hex = toHex(publicKey);
    if (!this.keys.get(call)?.has(hex) && !(shown instanceof Uint8Array)) this.learn(call, shown);
    const known = this.keys.get(call)?.get(hex);
    if (known === undefined) throw new ProofError("unknown key");
    known.trusted = true;
    this.confirmed.set(call, hex);
  }

  unconfirmKey(call: string): void {
    this.confirmed.delete(call);
  }

  /** Public key of the confirmed key of `call`, if any (even a revoked one). */
  confirmedKey(call: string): Uint8Array | null {
    const hex = this.confirmed.get(call);
    const known = hex === undefined ? undefined : this.keys.get(call)?.get(hex);
    return known === undefined ? null : known.key.publicKey.slice();
  }

  /** The keys heard for `call` (copies), oldest first. */
  knownKeys(call: string): KeyBody[] {
    return Array.from(this.keys.get(call)?.values() ?? []).map((k) => ({
      flags: k.key.flags, created: k.key.created, publicKey: k.key.publicKey.slice(), signature: k.key.signature.slice(),
    }));
  }

  // messages and proofs

  /**
   * Remember a message (shown as not signed). `hash` is `messageHash` of it. A message is told apart by
   * callsign, masked id and hash: two texts under one id are two messages. Adding it again moves it to the end.
   */
  addMessage(call: string, msgId: number, hash: Uint8Array): void {
    callBytes(call);
    const slot = this.messageSlot(call, msgId, hash);
    const now = this.expire();
    this.messages.delete(slot);
    this.messages.set(slot, { received: now });
    while (this.messages.size > MAX_MESSAGES) this.dropOldest(this.messages);
  }

  private messageSlot(call: string, msgId: number, hash: Uint8Array): string {
    return `${call}\u0000${maskId(msgId)}\u0000${toHex(needHash(hash))}`;
  }

  /**
   * Take a proof from sender `call`. False when it is dropped: it does not verify against a known key,
   * it replays one already held (the whole body counts), or there was no room for it. Held unverified
   * while the key is unknown.
   */
  addProof(call: string, body: Uint8Array): boolean {
    callBytes(call);
    const proof = parseProofBody(body);
    const now = this.expire();
    const slot = `${call}\u0000${toHex(body)}`;
    if (this.proofs.has(slot)) return false;
    const held: Held = {
      call, proof, numberHex: toHex(proof.keyNumber), received: now,
      old: Math.abs(this.utc() - proof.utc) > WINDOW_SECONDS, checked: new Map(),
      messages: proof.items.map((i) => this.messageSlot(call, i.msgId, i.hash)),
    };
    if (this.candidates(held).length > 0 && this.signer(held) === null) return false;
    this.proofs.set(slot, held);
    this.limitProofs(call);
    return this.proofs.has(slot);
  }

  private dropOldest<V>(book: Map<string, V>): void {
    const first = book.keys().next();
    if (first.done !== true) book.delete(first.value);
  }

  /** Keys of the sender that carry the number of the proof. */
  private candidates(held: Held): Known[] {
    return Array.from(this.keys.get(held.call)?.values() ?? []).filter((k) => k.numberHex === held.numberHex);
  }

  /** The known key that verifies the proof; one verification per proof and key, ever. */
  private signer(held: Held): Known | null {
    for (const k of this.candidates(held)) {
      let ok = held.checked.get(k.pubHex);
      if (ok === undefined) {
        ok = verifyProof(held.call, held.proof, k.key.publicKey);
        held.checked.set(k.pubHex, ok);
      }
      if (ok) return k;
    }
    return null;
  }

  private worth(held: Held): number {
    const signer = this.signer(held);
    const names = held.messages.some((slot) => this.messages.has(slot)) ? WORTH_NAMES_MESSAGE : 0;
    if (signer === null) return names;
    const confirmed = this.confirmed.get(held.call) === signer.pubHex && !signer.revoked && !held.old;
    return names + WORTH_KNOWN_KEY + (confirmed ? WORTH_CONFIRMED_KEY : 0);
  }

  /** Make room: the least worth go first, the oldest first among equals. */
  private limitProofs(call: string): void {
    const mine = Array.from(this.proofs.entries())
      .filter(([, h]) => h.call === call)
      .map(([slot, h]) => ({ slot, worth: this.worth(h) }))
      .filter((e) => e.worth < WORTH_CONFIRMED_KEY)
      .sort((a, b) => a.worth - b.worth); // stable: arrival order is kept inside one worth
    for (const e of mine.slice(0, Math.max(0, mine.length - MAX_UNCONFIRMED_PER_CALL))) this.proofs.delete(e.slot);
    if (this.proofs.size <= MAX_PROOFS) return;
    const all = Array.from(this.proofs.entries())
      .map(([slot, h]) => ({ slot, worth: this.worth(h) }))
      .sort((a, b) => a.worth - b.worth);
    for (const e of all.slice(0, this.proofs.size - MAX_PROOFS)) this.proofs.delete(e.slot);
  }

  /** State of a message given to `addMessage` (not_signed if unknown or expired). */
  state(call: string, msgId: number, hash: Uint8Array): ProofState {
    callBytes(call);
    this.expire();
    const none: ProofState = { state: "not_signed", old: false, keyNumberHex: "", publicKeyHex: "" };
    if (!this.messages.has(this.messageSlot(call, msgId, hash))) return none;
    const id = maskId(msgId);
    let best: Verdict = "not_signed";
    let result = none;
    for (const held of Array.from(this.proofs.values())) {
      if (held.call !== call) continue;
      // the cheap comparison first: a proof that does not name this message is never verified here
      if (!held.proof.items.some((i) => i.msgId === id && sameBytes(i.hash, hash))) continue;
      const signer = this.signer(held);
      if (signer === null) continue;
      const verdict = this.classify(held, signer);
      if (RANK.indexOf(verdict) < RANK.indexOf(best)) {
        best = verdict;
        result = {
          state: verdict === "old" ? "signed_unknown" : verdict,
          old: held.old,
          keyNumberHex: held.numberHex,
          publicKeyHex: signer.pubHex,
        };
      }
    }
    return result;
  }

  /** Who sent the held proofs. */
  callers(): string[] {
    return Array.from(new Set(Array.from(this.proofs.values(), (h) => h.call)));
  }

  /** The messages named by the held proofs of `call` whose signature is right. */
  signedItems(call: string): ProofItem[] {
    this.expire();
    const held = Array.from(this.proofs.values()).filter((h) => h.call === call && this.signer(h) !== null);
    return held.flatMap((h) => h.proof.items);
  }

  /** Every key that signed a message given to `addMessage`; `old`: only with old proofs. */
  signers(call: string, msgId: number, hash: Uint8Array): Array<{ publicKeyHex: string; old: boolean }> {
    callBytes(call);
    this.expire();
    if (!this.messages.has(this.messageSlot(call, msgId, hash))) return [];
    const id = maskId(msgId);
    const found = new Map<string, boolean>();
    for (const held of Array.from(this.proofs.values())) {
      if (held.call !== call || !held.proof.items.some((i) => i.msgId === id && sameBytes(i.hash, hash))) continue;
      const signer = this.signer(held);
      if (signer !== null) found.set(signer.pubHex, held.old && (found.get(signer.pubHex) ?? true));
    }
    return Array.from(found, ([publicKeyHex, old]) => ({ publicKeyHex, old }));
  }

  private classify(held: Held, signer: Known): Verdict {
    if (signer.revoked) return "wrong_key";
    const confirmed = this.confirmed.get(held.call);
    // a confirmed key that was revoked since does not make every other key a wrong one: the user can confirm the next
    if (confirmed !== undefined && confirmed !== signer.pubHex && this.keys.get(held.call)?.get(confirmed)?.revoked !== true) {
      return "wrong_key";
    }
    if (held.old) return "old";
    return confirmed === signer.pubHex ? "confirmed" : "signed_unknown";
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
