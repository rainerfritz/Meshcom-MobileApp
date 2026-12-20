// The one queue between the session and the node: one write at a time (two callers would interleave on BLE), in an order
// of importance, bounded.
//   class 0: CANCEL, RX_ACK, RX_HAVE, RX_DONE (small, and the other side waits for them)
//   class 1: texts with priority above 0 (EMCOM): never evicted from a full queue
//   class 2: TX_START, TX_DATA (TX_DATA of a number and index that already waits is not queued again)
//   class 3: texts with priority 0, QUERY, proofs, keys
// Inside one class the order is kept. The pieces of one text are one item: no other text goes between them (a frame of
// class 0 may, and no frame of the other classes: a text that is half written is finished first). A piece that is not sent
// drops the rest of its text (the text sender repeats the whole text).
//
// A write that does not settle within WRITE_LIMIT_MS frees the lane. What the late result does: nothing. The frame counts
// as lost, the modules repeat what matters; a late "false" or error is only logged at debug level. clear() (link down) empties the
// waiting items but keeps the lane busy until the write in flight settles or times out: a new write must not overlap it.
import { REPEAT_WINDOW_MS } from "./textSender";
import type { Log } from "./sessionGuard";
import { reasonOf } from "./sessionGuard";

export const WRITE_LIMIT_MS = 10_000;
export const QUEUE_MAX = 256; // frames
export const TEXT_WAIT_MS = REPEAT_WINDOW_MS;
const FIRST_KEEP_MS = 10 * 60_000;

export type FrameClass = 0 | 1 | 2 | 3;

const OP_SEND_TEXT = 0x02;
const OP_TX_START = 0x03;
const OP_TX_DATA = 0x04;
const OP_CANCEL = 0x05;
const OP_RX_ACK = 0x06;
const OP_RX_DONE = 0x07;
const OP_PROOF_TX = 0x08;
const OP_KEY_TX = 0x09;
const OP_RX_HAVE = 0x0a;
export const OP_QUERY = 0x01;

export function classOf(frame: Uint8Array): FrameClass {
  switch (frame[2]) {
    case OP_CANCEL: case OP_RX_ACK: case OP_RX_DONE: case OP_RX_HAVE: return 0;
    case OP_SEND_TEXT: return frame[5] > 0 ? 1 : 3; // reference (2 bytes), then the priority
    case OP_TX_START: case OP_TX_DATA: return 2;
    default: return 3;
  }
}

export const xidOfFrame = (f: Uint8Array): number => f[3] | (f[4] << 8);
export const isTextFrame = (f: Uint8Array): boolean => f[2] === OP_SEND_TEXT;
/** The reference of a SEND_TEXT frame. */
export const refOfFrame = (f: Uint8Array): number => f[3] | (f[4] << 8);
/** Frames of the signature: nobody repeats them, so their sender must know when one is lost. */
export const isSignFrame = (f: Uint8Array): boolean => f[2] === OP_PROOF_TX || f[2] === OP_KEY_TX;
export const isTxFrame = (f: Uint8Array): boolean => f[2] === OP_TX_START || f[2] === OP_TX_DATA;
export const isCancelOut = (f: Uint8Array): boolean => f[2] === OP_CANCEL && f[5] === 0;

interface Item { frames: Uint8Array[]; next: number; at: number }

export class SendQueue {
  private readonly lanes: Item[][] = [[], [], [], []];
  private size = 0;
  private closed = false;
  private busy = false;
  private token = 0;
  private startedAt = 0;
  private current: Item | null = null;
  private writing: Uint8Array | null = null;
  private readonly firstSent = new Map<number, number>(); // reference of a text -> its first write

  constructor(
    private readonly send: (frame: Uint8Array) => Promise<boolean>,
    private readonly now: () => number,
    private readonly log: Log,
    private readonly max = QUEUE_MAX,
    /** A frame that push() took and that was not written; `tried`: the write failed or hung, so it may have gone out. Must
     *  not push() itself. */
    private readonly lost: (frame: Uint8Array, tried: boolean) => void = () => undefined,
  ) {}

  private tell(frames: Uint8Array[], tried = false): void {
    for (const f of frames) {
      try {
        this.lost(f, tried);
      } catch (e) {
        this.log(4, `lost frame: ${reasonOf(e)}`);
      }
    }
  }

  get length(): number {
    return this.size;
  }

  /** A stopped session takes nothing; open() lets it start again. */
  close(): void {
    this.closed = true;
    this.clear();
  }

  open(): void {
    this.closed = false;
  }

  /** The frames as one item of class `cls`. false: no room (a frame of a lower class may be dropped to make room). */
  push(frames: Uint8Array[], cls: FrameClass): boolean {
    if (this.closed) return false;
    if (frames.length === 0) return true;
    const only = frames[0] as Uint8Array;
    if (frames.length === 1 && only[2] === OP_TX_DATA && this.waits(only)) return true; // the same block waits already
    while (this.size + frames.length > this.max) if (!this.evict(cls)) {
      this.log(4, "send queue full, frame dropped");
      return false;
    }
    const first = isTextFrame(only) ? this.firstSent.get(refOfFrame(only)) : undefined; // a repeat: the node counts from the first one
    this.lanes[cls].push({ frames, next: 0, at: first ?? this.now() });
    this.size += frames.length;
    this.pump();
    return true;
  }

  private waits(f: Uint8Array): boolean {
    for (const it of this.lanes[2] as Item[]) {
      for (let k = it.next; k < it.frames.length; k += 1) {
        const w = it.frames[k] as Uint8Array;
        if (w[2] === OP_TX_DATA && xidOfFrame(w) === xidOfFrame(f) && w[5] === f[5]) return true;
      }
    }
    return false;
  }

  /** The newest waiting item of a class below `cls`, not one that is half sent. Classes 0 and 1 are never evicted. */
  private evict(cls: FrameClass): boolean {
    for (let c = 3; c > Math.max(cls, 1); c -= 1) {
      const lane = this.lanes[c];
      for (let i = lane.length - 1; i >= 0; i -= 1) {
        const it = lane[i] as Item;
        if (it.next > 0) continue;
        lane.splice(i, 1);
        this.size -= it.frames.length;
        this.tell(it.frames);
        return true;
      }
    }
    return false;
  }

  /** Removes the waiting frames for which `pred` is true (a half sent text loses its remaining pieces only if they match). */
  dropIf(pred: (f: Uint8Array) => boolean): number {
    let n = 0;
    const out: Uint8Array[] = [];
    for (const lane of this.lanes) {
      for (let i = lane.length - 1; i >= 0; i -= 1) {
        const it = lane[i] as Item;
        const keep = it.frames.filter((f, k) => k < it.next || !pred(f));
        const gone = it.frames.length - keep.length;
        if (gone === 0) continue;
        n += gone;
        out.push(...it.frames.filter((f) => !keep.includes(f)));
        this.size -= gone;
        if (keep.length === it.next) lane.splice(i, 1);
        else it.frames = keep;
      }
    }
    this.tell(out);
    return n;
  }

  /** Link down: nothing that waits survives. The write in flight is not cancelled (see the top of the file). */
  clear(): void {
    const out = this.lanes.flatMap((lane) => lane.flatMap((it) => it.frames.slice(it.next)));
    for (const lane of this.lanes) lane.length = 0;
    this.size = 0;
    this.current = null;
    this.tell(out);
  }

  /** Called every second: frees a lane whose write hangs. */
  tick(): void {
    const age = this.now() - this.startedAt;
    if (this.busy && age < 0) this.startedAt = this.now(); // the clock was set back: the limit starts anew
    else if (this.busy && age >= WRITE_LIMIT_MS) {
      this.log(4, "write took too long, lane freed");
      this.token += 1; // the late result is ignored
      this.busy = false;
      if (this.writing !== null) this.tell([this.writing], true);
      this.writing = null;
      this.abort(this.current);
    }
    this.pump();
  }

  private abort(item: Item | null): void {
    if (item === null) return;
    for (const lane of this.lanes) {
      const i = lane.indexOf(item);
      if (i < 0) continue;
      this.size -= item.frames.length - item.next;
      lane.splice(i, 1);
      this.tell(item.frames.slice(item.next));
    }
  }

  private pick(): Item | null {
    const first = (c: number): Item | null => (this.lanes[c] as Item[])[0] ?? null;
    const urgent = first(0);
    if (urgent !== null) return urgent;
    for (const c of [1, 3]) {
      const half = first(c); // a text that is half written is finished before another text starts
      if (half !== null && half.next > 0) return half;
    }
    return first(1) ?? first(2) ?? first(3);
  }

  /** The app was frozen: a text that waited longer than the node remembers it must not go out, it could be on air already. */
  private dropLateTexts(): void {
    const now = this.now();
    for (const [ref, at] of Array.from(this.firstSent)) {
      if (at > now) this.firstSent.set(ref, now);
      else if (now - at > FIRST_KEEP_MS) this.firstSent.delete(ref);
    }
    for (const lane of [this.lanes[1], this.lanes[3]]) {
      for (const it of lane.slice()) {
        it.at = Math.min(it.at, now);
        if (now - it.at >= TEXT_WAIT_MS && isTextFrame(it.frames[0] as Uint8Array)) this.abort(it);
      }
    }
  }

  private pump(): void {
    if (this.busy) return;
    this.dropLateTexts();
    const item = this.pick();
    if (item === null) return;
    const frame = item.frames[item.next] as Uint8Array;
    if (isTextFrame(frame) && !this.firstSent.has(refOfFrame(frame))) this.firstSent.set(refOfFrame(frame), this.now());
    item.next += 1;
    this.size -= 1;
    if (item.next >= item.frames.length) {
      for (const lane of this.lanes) if (lane[0] === item) lane.shift();
    }
    this.busy = true;
    this.token += 1;
    const mine = this.token;
    this.startedAt = this.now();
    this.current = item;
    this.writing = frame;
    let write: Promise<boolean>;
    try {
      write = Promise.resolve(this.send(frame));
    } catch (e) {
      write = Promise.reject(e);
    }
    write.then(
      (ok) => this.settled(mine, item, ok, ok ? "" : "not sent"),
      (e: unknown) => this.settled(mine, item, false, reasonOf(e)),
    );
  }

  private settled(mine: number, item: Item, ok: boolean, why: string): void {
    if (mine !== this.token) {
      if (!ok) this.log(7, `late write result: ${why}`);
      return;
    }
    this.busy = false;
    const frame = this.writing;
    this.writing = null;
    if (!ok) {
      this.log(7, `write failed: ${why}`);
      if (frame !== null) this.tell([frame], true);
      this.abort(item);
    }
    this.pump();
  }
}
