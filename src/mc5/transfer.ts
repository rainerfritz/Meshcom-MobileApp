// One outgoing and one incoming object transfer (image, voice, file), seen from the app.
// Contract: docs/mc5/mc5-app-api.md. Pure apart from the injected store, clock and random source; there are no timers:
// the session calls tick() about once a second.
//
// Calls are queued, one queue for the outgoing and one for the incoming direction, so slow storage of incoming blocks
// never delays TX_DATA. The caller passes one frame at a time, but tick(), cancel() and start() can arrive while the
// asynchronous store still works on a block, and no state may change in the middle of that. tick() does not wait for a
// queue that is still busy: it skips that direction (the next tick does the work, nothing is counted in ticks).
// Every call to the store or the XidStore has 10 s (transferGuard.ts); more is a failure of that call, and a result
// that arrives later is thrown away.
//
// frameParts() and tickParts() give one promise per direction. The session applies each as soon as it settles and does
// not wait for the other one (nor for the previous frame): else slow storage holds back TX_DATA all the same. Inside one
// direction they settle in order. onFrame() and tick() are the same in one promise, for callers that do not care.
//
// Time limits run on the time the app was awake (transferClock.ts); only the XidStore gets the time of the wall.
//
// The link: linkLost() is one flag. Only a STATE frame that was submitted after it clears it. While it is set no timer
// runs, a start() waits (it sends TX_START with the first STATE), and frames that are processed anyway change no timer.
import { buildCancel, buildTxStart, LIMITS } from "./link";
import { AwakeClock } from "./transferClock";
import { Incoming, MAX_BLOCKS, cleanName } from "./transferIn";
import { Guard, Queue, guardStore, guardXids } from "./transferGuard";
import { Recent } from "./transferMemo";
import { Outgoing, blockCount } from "./transferOut";
import type {
  BlockStore, Direction, Kind, NodeFrame, StateFrame, TransferEffect, TransferProgress, XidStore,
} from "./types";

export { cleanName };

export const XID_REUSE_MS = 600_000;
const XID_TRIES = 16;
const NUMBERS_MAX = 32;
export const CANCEL_AGAIN_MS = 5_000; // a STATE younger than this may have crossed our CANCEL
const OP_CANCEL = 0x05;

export type TransferErrorReason = "busy" | "too_big" | "bad_dest" | "bad_name" | "empty" | "storage";

export class TransferError extends Error {
  constructor(readonly reason: TransferErrorReason) {
    super(`transfer refused: ${reason}`);
    this.name = "TransferError";
  }
}

export interface TransfersOptions {
  store: BlockStore;
  xids: XidStore;
  now: () => number;
  sha256: (data: Uint8Array) => Uint8Array;
  random: () => number;
  isBlocked: (call: string) => boolean;
}

export interface StartParams { dest: string; kind: Kind; format: number; name: string; data: Uint8Array }

export class Transfers {
  private readonly out: Outgoing;
  private readonly inc: Incoming;
  private readonly guard: Guard;
  private readonly xids: XidStore;
  private readonly outQ = new Queue();
  private readonly inQ = new Queue();
  private readonly clock: AwakeClock;
  private readonly ended = new Recent<true>(NUMBERS_MAX, XID_REUSE_MS); // numbers the node ended itself
  private readonly cancelled = new Recent<number>(NUMBERS_MAX, XID_REUSE_MS); // numbers we cancelled -> time of the last CANCEL
  private down = false;

  constructor(private readonly opts: TransfersOptions) {
    this.clock = new AwakeClock(opts.now);
    const { now } = this.clock;
    this.guard = new Guard(now);
    this.xids = guardXids(opts.xids, this.guard);
    this.out = new Outgoing(now);
    this.inc = new Incoming({ store: guardStore(opts.store, this.guard), now, isBlocked: opts.isBlocked });
  }

  /** An outgoing job; a number that stops running because of it is noted: ended by the node or cancelled by us. */
  private async outJob(job: () => Promise<TransferEffect[]> | TransferEffect[]): Promise<TransferEffect[]> {
    const before = this.out.xid;
    const effects = await job();
    if (before !== null && this.out.xid !== before) {
      const now = this.clock.now();
      if (effects.some((e) => e.type === "send" && e.frame[2] === OP_CANCEL)) this.cancelled.set(String(before), now, now);
      else this.ended.set(String(before), true, now);
    }
    return effects;
  }

  start(p: StartParams): Promise<{ xid: number; effects: TransferEffect[] }> {
    return this.outQ.run(async () => {
      if (this.out.xid !== null) throw new TransferError("busy");
      if (p.data.length === 0) throw new TransferError("empty");
      const bl = this.out.blockLength;
      if (p.data.length > LIMITS[p.kind] || blockCount(p.data.length, bl) > MAX_BLOCKS) throw new TransferError("too_big");
      const digest = this.opts.sha256(p.data).slice(0, 8);
      const probe = { xid: 1, kind: p.kind, format: p.format, size: p.data.length, digest, dest: p.dest, name: p.name };
      try {
        buildTxStart(probe);
      } catch {
        try {
          buildTxStart({ ...probe, name: "x" });
        } catch {
          throw new TransferError("bad_dest");
        }
        throw new TransferError("bad_name");
      }
      const now = this.opts.now();
      const xid = await this.pickXid(now);
      const meta = { kind: p.kind, format: p.format, size: p.data.length, blockLength: bl, name: p.name };
      try {
        await this.xids.add(xid, now); // the number is kept before TX_START leaves: an app restart must not reuse it
      } catch {
        throw new TransferError("storage");
      }
      return { xid, effects: this.out.begin(xid, p.dest, meta, p.data, digest, this.down) };
    });
  }

  /** A number from 1 to 65535 that was not used in the last 10 minutes, also not before an app restart. */
  private async pickXid(now: number): Promise<number> {
    let recent: number[];
    try {
      recent = await this.xids.recent(now - XID_REUSE_MS);
    } catch {
      throw new TransferError("storage");
    }
    const used = new Set(recent);
    for (let i = 0; i < XID_TRIES; i += 1) {
      const xid = 1 + Math.floor(this.opts.random() * 65535);
      if (xid >= 1 && xid <= 65535 && !used.has(xid)) return xid;
    }
    throw new TransferError("busy"); // no free number found: try again a little later
  }

  /** Ends this outgoing transfer as failed without a frame (the node it ran on is gone). */
  abortOut(xid: number, reason: number): Promise<TransferEffect[]> {
    return this.outQ.run(() => this.outJob(() => this.out.abort(xid, reason)));
  }

  /** The same for what comes in; the stored parts stay. */
  abortIn(reason: number): Promise<TransferEffect[]> {
    return this.inQ.run(async () => this.inc.abort(reason));
  }

  cancel(direction: Direction, xid: number): Promise<TransferEffect[]> {
    if (direction === 0) return this.outQ.run(() => this.outJob(() => this.out.cancel(xid)));
    return this.inQ.run(() => this.inc.cancel(xid));
  }

  onFrame(frame: NodeFrame): Promise<TransferEffect[]> {
    return Promise.all(this.frameParts(frame)).then((parts) => parts.flat());
  }

  /** The effects of a frame, one promise per direction it concerns. */
  frameParts(frame: NodeFrame): Promise<TransferEffect[]>[] {
    switch (frame.op) {
      case "txNeed": return [this.outQ.run(() => this.outJob(() => this.out.onNeed(frame)))];
      case "txState": return [this.outQ.run(() => this.outJob(() => this.out.onState(frame)))];
      case "rxOffer": return [this.inQ.run(() => this.inFrame(() => this.inc.onOffer(frame)))];
      case "rxData": return [this.inQ.run(() => this.inFrame(() => this.inc.onData(frame), true))];
      case "rxState": return [this.inQ.run(() => this.inFrame(() => this.inc.onState(frame)))];
      case "error": {
        const o = this.outQ.run(() => this.outJob(() => this.out.onError(frame)));
        const i = this.inQ.run(() => this.inFrame(() => this.inc.onError(frame)));
        return [o, i];
      }
      case "state": {
        const wasDown = this.down;
        this.down = false; // at once, not in the queue: a linkLost() that comes later wins
        const o = this.outQ.run(() => this.outJob(() => this.nodeState(frame, wasDown)));
        const i = this.inQ.run(() => this.inFrame(() => this.inc.onNodeState(frame, wasDown)));
        return [o, i];
      }
      default: return [];
    }
  }

  /** Incoming frames first drop what the user blocked in the meantime; a block of the dropped object is not looked at. */
  private async inFrame(job: () => Promise<TransferEffect[]> | TransferEffect[], skipIfDropped = false): Promise<TransferEffect[]> {
    const effects = await this.inc.dropBlocked();
    if (skipIfDropped && effects.length > 0) return effects;
    return [...effects, ...(await job())];
  }

  /** STATE for the outgoing side. A number the node still runs that is ours from before an app restart is cancelled. */
  private async nodeState(f: StateFrame, wasDown: boolean): Promise<TransferEffect[]> {
    const effects = this.out.onNodeState(f, wasDown);
    const stale = f.txXid;
    const now = this.clock.now();
    if (f.listen !== 5 || stale === 0 || stale === this.out.xid || this.ended.has(String(stale), now)) return effects;
    const cancel = (): TransferEffect[] => {
      this.cancelled.set(String(stale), now, now);
      return [...effects, { type: "send", frame: buildCancel(stale, 0) }];
    };
    const at = this.cancelled.get(String(stale), now);
    if (at !== undefined) return wasDown || now - at >= CANCEL_AGAIN_MS ? cancel() : effects; // our CANCEL got lost
    let recent: number[];
    try {
      recent = await this.xids.recent(this.opts.now() - XID_REUSE_MS);
    } catch {
      return effects;
    }
    if (!recent.includes(stale)) return effects; // not ours: another app's transfer, leave it alone
    return cancel();
  }

  /** The link is down: keep everything and stop the timers until a STATE frame comes. */
  linkLost(): void {
    this.down = true;
  }

  tick(): Promise<TransferEffect[]> {
    return Promise.all(this.tickParts()).then((parts) => parts.flat());
  }

  /** The effects of a tick, one promise per direction. */
  tickParts(): Promise<TransferEffect[]>[] {
    this.clock.tick();
    this.guard.expire();
    const o = this.outQ.busy ? Promise.resolve([]) : this.outQ.run(() => this.outJob(() => (this.down ? this.out.announceLost() : this.out.tick())));
    const i = this.inQ.busy
      ? Promise.resolve([])
      : this.inQ.run(async () => [...(await this.inc.dropBlocked()), ...(this.down ? [] : this.inc.tick())]);
    return [o, i];
  }

  active(): TransferProgress[] {
    const list = [this.out.progress(), this.inc.progress()];
    return list.filter((p): p is TransferProgress => p !== null);
  }
}
