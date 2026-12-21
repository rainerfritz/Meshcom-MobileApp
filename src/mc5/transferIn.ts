// Incoming side of the object transfer (contract: docs/mc5/mc5-app-api.md, "Image, voice, file: receiving").
// Offer, sender name and blocks come from the radio and are untrusted. The store is asynchronous: RX_ACK is only
// emitted after put() resolved. The caller (Transfers) serialises all calls of this direction, so one frame is finished
// before the next.
//
// For the author of the BlockStore (src/DBservices):
// - An object is the key (sender, number, digest) plus its size, kind and block length. If an offer arrives with the
//   key of an object this app has opened before but with another size, kind or block length, it is a new object:
//   drop(key) is called first, then open(key, meta). drop(key) must remove every part and every record of the key.
// - Any call that does not answer within 10 s (see transferGuard.ts) counts as a failure; its late result is thrown
//   away. put() must therefore be safe to run twice for one block, and a late open() must not leave a half-open object
//   that blocks the next open() of the same key.
// - open() answers a map of exactly 32 bytes (block n is bit 7 - n % 8 of byte n / 8); bits beyond the object are ignored.
// - finish() returns the id of the object; a digest that does not match removes the parts and answers null.
// - A finished object can be offered again (the node did not hear RX_DONE, the app was restarted): open() of its key
//   answers the full map and finish() the same id every time. The effect "stored" can then come a second time, for
//   example after an app restart: the receiver of the effect tells objects apart by objectId.
//
// After the last block the object is remembered until RX_STATE ends it (at most 10 minutes): RX_DONE is repeated every
// 5 s and every RX_DATA of it gets RX_ACK and RX_DONE, because RX_DONE is ignored by the node while an RX_ACK is missing.
// Offers that were cancelled or refused here are remembered for 10 minutes and answered with CANCEL.
import { buildCancel, buildQuery, buildRxAck, buildRxDone, buildRxHave, HAVE_MAP_BYTES, LIMITS, MAX_BLOCK, MAX_NAME_BYTES } from "./link";
import { Reason } from "./types";
import type {
  BlockStore, ErrorFrame, ObjectKey, ObjectMeta, RxDataFrame, RxOfferFrame, RxStateFrame, StateFrame, TransferEffect,
  TransferProgress, TransferStateName,
} from "./types";
import { Recent } from "./transferMemo";
import { blockCount, STATE_NAMES } from "./transferOut";

export const IN_IDLE_TIMEOUT_MS = 1_200_000; // a silent incoming transfer; the parts stay
export const PUT_FAILS_MAX = 3; // blocks in a row the store could not keep, then CANCEL
export const MAX_BLOCKS = 255;
export const RX_DONE_EVERY_MS = 5_000;
export const RX_DONE_KEEP_MS = 600_000;
export const RX_ERROR_WAIT_MS = 5_000; // ERROR 11: RX_STATE with the real reason may be on the way
export const IN_QUERY_GAP_MS = 30_000;
export const REFUSED_KEEP_MS = 600_000;
const REFUSED_MAX = 64;
const FINISHED_MAX = 64;
const KNOWN_MAX = 32;
const CLOSED_MAX = 8;

const OP_RX_ACK = 0x06;
const OP_RX_DONE = 0x07;
const OP_RX_HAVE = 0x0a;

/** A name from the radio is data: no slash or backslash (becomes "_"), no control character, at most 40 bytes. */
export function cleanName(name: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let bytes = 0;
  for (const ch of name) {
    const c = /[\p{Cc}\p{Cs}]/u.test(ch) ? "" : ch === "/" || ch === "\\" ? "_" : ch;
    const n = encoder.encode(c).length;
    if (bytes + n > MAX_NAME_BYTES) break;
    out += c;
    bytes += n;
  }
  return out;
}

function cleanSender(sender: string): string {
  return sender.replace(/[\p{Cc}\p{Cs}/\\]/gu, "").trim();
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function haveBits(have: Uint8Array, total: number): number {
  let n = 0;
  for (let i = 0; i < total; i += 1) n += (have[i >> 3] >> (7 - (i & 7))) & 1;
  return n;
}

function fullMap(total: number): Uint8Array {
  const out = new Uint8Array(HAVE_MAP_BYTES);
  for (let i = 0; i < total; i += 1) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

function mask(have: Uint8Array, total: number): Uint8Array {
  const keep = fullMap(total);
  return keep.map((b, i) => b & have[i]);
}

interface Run {
  xid: number; key: ObjectKey; meta: ObjectMeta; total: number; have: Uint8Array; since: number;
  putFails: number; state: TransferStateName; reason: number;
  errAt: number | null; // ERROR 11 seen: RX_STATE gets 5 s to say why
}

/** An object that is complete here and waits for the node to end it with RX_STATE. */
interface Closed {
  xid: number; id: string; meta: ObjectMeta; total: number; ok: boolean; at: number; sentAt: number; errAt: number | null;
}

export interface IncomingDeps { store: BlockStore; now: () => number; isBlocked: (call: string) => boolean }

const objId = (k: ObjectKey): string => `${k.sender}|${k.xid}|${k.digestHex}`;
const sameMeta = (a: ObjectMeta, b: ObjectMeta): boolean => a.kind === b.kind && a.size === b.size && a.blockLength === b.blockLength;
const isFinal = (name: TransferStateName): boolean => name === "done" || name === "refused" || name === "cancelled" || name === "failed";

export class Incoming {
  private run: Run | null = null;
  private readonly closed = new Map<number, Closed>();
  private readonly refused = new Recent<true>(REFUSED_MAX, REFUSED_KEEP_MS);
  private readonly finished = new Recent<true>(FINISHED_MAX, Number.POSITIVE_INFINITY); // reported as stored
  private readonly known = new Recent<ObjectMeta>(KNOWN_MAX, Number.POSITIVE_INFINITY); // meta of the objects opened
  private queryAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: IncomingDeps) {}

  progress(): TransferProgress | null {
    return this.run ? this.view(this.run) : null;
  }

  private view(r: Run): TransferProgress {
    return {
      direction: 1, xid: r.xid, peer: r.key.sender, state: r.state, reason: r.reason,
      done: haveBits(r.have, r.total), total: r.total, meta: r.meta,
    };
  }

  private show(r: Run, state: TransferStateName, reason = 0): TransferEffect {
    r.state = state;
    r.reason = reason;
    return { type: "progress", progress: this.view(r) };
  }

  private cancelFrame(xid: number): TransferEffect {
    return { type: "send", frame: buildCancel(xid, 1) };
  }

  /** Answer CANCEL and remember it: the node offers the same object again after a QUERY or a reconnect. */
  private refuse(id: string, xid: number): TransferEffect[] {
    this.refused.set(id, true, this.deps.now());
    return [this.cancelFrame(xid)];
  }

  /** The node tells us about an object. Every offer is answered: RX_HAVE with the real map, or CANCEL and nothing shown. */
  async onOffer(f: RxOfferFrame): Promise<TransferEffect[]> {
    if (f.xid < 1) return [];
    const now = this.deps.now();
    const sender = cleanSender(f.sender);
    const key: ObjectKey = { sender, xid: f.xid, digestHex: hex(f.digest) };
    const id = objId(key);
    if (this.refused.has(id, now)) return [this.cancelFrame(f.xid)];
    if (sender !== "" && this.deps.isBlocked(sender)) return this.refuse(id, f.xid);
    const limit = (LIMITS as Readonly<Record<number, number | undefined>>)[f.kind] ?? 0;
    const bl = f.blockLength;
    const sane = sender !== "" && f.digest.length === 8 && f.size >= 1 && f.size <= limit
      && bl >= 1 && bl <= MAX_BLOCK && blockCount(f.size, bl) <= MAX_BLOCKS;
    if (!sane) return this.refuse(id, f.xid);
    const meta: ObjectMeta = { kind: f.kind, format: f.format, size: f.size, blockLength: bl, name: cleanName(f.name) };
    const total = blockCount(f.size, bl);
    const closed = this.closed.get(f.xid);
    if (closed !== undefined) {
      this.closed.delete(f.xid);
      if (closed.id === id && closed.ok && sameMeta(closed.meta, meta)) {
        // the node did not hear RX_DONE: all blocks are here, say so again
        this.closed.set(f.xid, { ...closed, sentAt: now });
        return [{ type: "send", frame: buildRxHave(f.xid, fullMap(total)) }, { type: "send", frame: buildRxDone(f.xid, true) }];
      }
    }
    const out: TransferEffect[] = [];
    const old = this.run;
    if (old && objId(old.key) === id && sameMeta(old.meta, meta)) {
      // every QUERY brings the offer of the running object again: the map in memory is the truth
      old.since = now;
      old.errAt = null;
      return [{ type: "send", frame: buildRxHave(f.xid, old.have) }];
    }
    if (old) {
      this.run = null; // the node moved on; the parts stay in the store
      out.push(this.show(old, "cancelled"));
    }
    const prev = this.known.get(id, now);
    if (prev !== undefined && !sameMeta(prev, meta)) {
      await this.dropQuiet(key); // another object under the same key: its parts are of no use
      this.finished.delete(id);
    }
    let have: Uint8Array | null = null;
    try {
      have = await this.deps.store.open(key, meta);
    } catch {
      have = null;
    }
    if (have === null || have.length !== HAVE_MAP_BYTES) return [...out, ...this.refuse(id, f.xid)];
    this.known.set(id, meta, now);
    const r: Run = {
      xid: f.xid, key, meta, total, have: mask(have, total), since: this.deps.now(), putFails: 0, state: "accepted",
      reason: 0, errAt: null,
    };
    this.run = r;
    out.push({ type: "send", frame: buildRxHave(f.xid, r.have) });
    if (haveBits(r.have, total) === total) return [...out, ...(await this.complete(r))];
    out.push(this.show(r, "accepted"));
    return out;
  }

  async onData(f: RxDataFrame): Promise<TransferEffect[]> {
    const r = this.run;
    if (!r || r.xid !== f.xid) return this.unknown(f);
    if (f.index >= r.total) return [];
    const bl = r.meta.blockLength;
    if (f.data.length !== Math.min(bl, r.meta.size - f.index * bl)) return [];
    r.since = this.deps.now();
    const bit = 0x80 >> (f.index & 7);
    if ((r.have[f.index >> 3] & bit) === 0) {
      try {
        await this.deps.store.put(r.key, f.index, f.data.slice());
      } catch {
        r.putFails += 1; // no ACK: the node repeats the block
        if (r.putFails < PUT_FAILS_MAX) return [];
        if (this.run === r) this.run = null;
        return [this.cancelFrame(r.xid), this.show(r, "failed", Reason.badFrame)];
      }
      r.putFails = 0;
      if (this.run !== r) return []; // cancelled while the store worked (cannot happen with the queue; defensive)
      r.have[f.index >> 3] |= bit;
    }
    const out: TransferEffect[] = [{ type: "send", frame: buildRxAck(r.xid, f.index) }];
    if (haveBits(r.have, r.total) === r.total) return [...out, ...(await this.complete(r))];
    out.push(this.show(r, "in_progress"));
    return out;
  }

  /** RX_DATA of no open transfer: a finished object gets RX_ACK and RX_DONE; any other number asks the node with QUERY. */
  private unknown(f: RxDataFrame): TransferEffect[] {
    const now = this.deps.now();
    const c = this.closed.get(f.xid);
    if (c !== undefined) {
      const bl = c.meta.blockLength;
      if (f.index >= c.total || f.data.length !== Math.min(bl, c.meta.size - f.index * bl)) return [];
      c.sentAt = now;
      return [{ type: "send", frame: buildRxAck(f.xid, f.index) }, { type: "send", frame: buildRxDone(f.xid, c.ok) }];
    }
    this.queryAt = Math.min(this.queryAt, now);
    if (f.xid < 1 || now - this.queryAt < IN_QUERY_GAP_MS) return [];
    this.queryAt = now;
    return [{ type: "send", frame: buildQuery() }]; // the node answers with STATE and, if it holds an incoming object, RX_OFFER
  }

  private remember(r: Run, ok: boolean): void {
    const now = this.deps.now();
    this.closed.delete(r.xid);
    this.closed.set(r.xid, { xid: r.xid, id: objId(r.key), meta: r.meta, total: r.total, ok, at: now, sentAt: now, errAt: null });
    while (this.closed.size > CLOSED_MAX) {
      const first = this.closed.keys().next();
      if (first.done === true) break;
      this.closed.delete(first.value);
    }
  }

  private async complete(r: Run): Promise<TransferEffect[]> {
    let id: number | null = null;
    let broken = false;
    try {
      id = await this.deps.store.finish(r.key);
    } catch {
      broken = true;
    }
    this.run = null;
    if (broken) return [this.cancelFrame(r.xid), this.show(r, "failed", Reason.badFrame)]; // parts stay for a new offer
    if (id === null) {
      this.remember(r, false);
      return [{ type: "send", frame: buildRxDone(r.xid, false) }, this.show(r, "failed", Reason.digestWrong)];
    }
    this.remember(r, true);
    const out: TransferEffect[] = [{ type: "send", frame: buildRxDone(r.xid, true) }];
    const oid = objId(r.key);
    if (!this.finished.has(oid, this.deps.now())) {
      this.finished.set(oid, true, this.deps.now());
      out.push({ type: "stored", objectId: id, key: r.key, meta: r.meta });
    }
    r.have = fullMap(r.total);
    out.push(this.show(r, "done"));
    return out;
  }

  onState(f: RxStateFrame): TransferEffect[] {
    const name = STATE_NAMES[f.state];
    if (name === undefined) return [];
    if (isFinal(name)) this.closed.delete(f.xid);
    const r = this.run;
    if (!r || r.xid !== f.xid) return [];
    r.since = this.deps.now();
    if (name === "done") return []; // only our own finish ends an incoming transfer
    if (isFinal(name)) this.run = null; // the parts stay: the sender can offer again
    else r.errAt = null;
    return [this.show(r, name, f.reason)];
  }

  /** ERROR for RX_ACK, RX_DONE or RX_HAVE. Reason 11 (unknown number) waits 5 s: RX_STATE carries the real reason. */
  onError(f: ErrorFrame): TransferEffect[] {
    if (f.operation !== OP_RX_ACK && f.operation !== OP_RX_DONE && f.operation !== OP_RX_HAVE) return [];
    const now = this.deps.now();
    const c = this.closed.get(f.ref);
    if (c !== undefined) {
      if (f.reason !== Reason.unknownTransfer) this.closed.delete(f.ref);
      else if (c.errAt === null) c.errAt = now;
      return [];
    }
    const r = this.run;
    if (!r || f.ref !== r.xid) return [];
    if (f.reason === Reason.unknownTransfer) {
      if (r.errAt === null) r.errAt = now;
      return [];
    }
    this.run = null;
    return [this.show(r, "failed", f.reason)];
  }

  /** STATE of the node. `wasDown`: the link was down before this frame. */
  onNodeState(f: StateFrame, wasDown: boolean): TransferEffect[] {
    const r = this.run;
    if (f.listen !== 5) {
      this.closed.clear();
      if (!r) return [];
      this.run = null;
      return [this.show(r, "failed", Reason.notMc5)];
    }
    if (!r || !wasDown) return [];
    r.since = this.deps.now();
    if (f.rxXid === r.xid) return [];
    this.run = null; // the node has no such transfer any more; the parts stay
    return [this.show(r, "failed", Reason.timeout)];
  }

  async cancel(xid: number): Promise<TransferEffect[]> {
    const r = this.run;
    if (!r || r.xid !== xid) return [];
    this.run = null;
    this.refused.set(objId(r.key), true, this.deps.now());
    await this.dropQuiet(r.key);
    return [this.cancelFrame(xid), this.show(r, "cancelled", Reason.stoppedByUser)];
  }

  /** The node is another one now: the parts stay, so the object can go on when its node is back. Nothing is sent. */
  abort(reason: number): TransferEffect[] {
    this.closed.clear();
    const r = this.run;
    this.run = null;
    return r === null ? [] : [this.show(r, "failed", reason)];
  }

  /** The user blocked the sender while its object comes in. */
  async dropBlocked(): Promise<TransferEffect[]> {
    const r = this.run;
    if (!r || !this.deps.isBlocked(r.key.sender)) return [];
    return this.cancel(r.xid);
  }

  private async dropQuiet(key: ObjectKey): Promise<void> {
    try {
      await this.deps.store.drop(key);
    } catch {
      // nothing left to do: the part is removed by the next offer or by the store's own cleaning
    }
  }

  /** Repeats RX_DONE of finished objects, ends what the node does not know, and a transfer that has been silent too long. */
  tick(): TransferEffect[] {
    const now = this.deps.now();
    const out: TransferEffect[] = [];
    for (const c of Array.from(this.closed.values())) {
      c.at = Math.min(c.at, now);
      c.sentAt = Math.min(c.sentAt, now);
      if (c.errAt !== null) c.errAt = Math.min(c.errAt, now);
      if (now - c.at >= RX_DONE_KEEP_MS || (c.errAt !== null && now - c.errAt >= RX_ERROR_WAIT_MS)) {
        this.closed.delete(c.xid);
      } else if (now - c.sentAt >= RX_DONE_EVERY_MS) {
        c.sentAt = now;
        out.push({ type: "send", frame: buildRxDone(c.xid, c.ok) });
      }
    }
    const r = this.run;
    if (!r) return out;
    r.since = Math.min(r.since, now);
    if (r.errAt !== null) r.errAt = Math.min(r.errAt, now);
    if (r.errAt !== null && now - r.errAt >= RX_ERROR_WAIT_MS) {
      this.run = null;
      return [...out, this.show(r, "failed", Reason.unknownTransfer)];
    }
    if (now - r.since < IN_IDLE_TIMEOUT_MS) return out;
    this.run = null;
    return [...out, this.show(r, "failed", Reason.timeout)];
  }
}
