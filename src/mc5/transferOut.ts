// Outgoing side of the object transfer (contract: docs/mc5/mc5-app-api.md, "Image, voice, file: sending").
// One transfer at a time. The app holds the whole object until TX_STATE ends it. Frames from the node are untrusted:
// whatever does not fit the open transfer is ignored. The caller (Transfers) serialises all calls.
//
// What the node does (firmware mc5_app.cpp, mc5_xfer_tx.cpp), and what this file does about it:
// - An accepted TX_START gets no answer. The first sign is TX_STATE after the receiver replied; 5 minutes and more are
//   normal, a running transfer can be silent for about 8 minutes. Silence is therefore never answered with a new
//   TX_START but with QUERY: STATE names the number of the running outgoing transfer (0 = none).
// - TX_START while any outgoing transfer runs, also with the same number: ERROR 2. ERROR 2 is no proof that the node
//   never took ours, so the waiting state is cleared by STATE with our number, and cancel() always sends CANCEL.
// - A number started less than 10 minutes ago and not running: ERROR 10 (the receiver still knows it). After 10 minutes
//   the same number is accepted anew and the receiver resumes or repeats its result.
// - ERROR and STATE leave the node before TX_STATE, so ERROR 11 or STATE 0 can overtake the final state: wait 5 s.
import { buildCancel, buildQuery, buildTxData, buildTxStart, MAX_BLOCK } from "./link";
import { Reason } from "./types";
import type {
  ErrorFrame, ObjectMeta, StateFrame, TransferEffect, TransferProgress, TransferStateName, TxNeedFrame, TxStateFrame,
} from "./types";

export const OUT_SILENCE_FIRST_MS = 30_000; // nothing heard since TX_START: ask with QUERY
export const OUT_SILENCE_MS = 120_000; // nothing heard since the node last showed the transfer: ask with QUERY
export const QUERY_GAP_MS = 30_000; // at most one QUERY per this time for silence
export const BUSY_QUERY_MS = 10_000; // while ERROR 2 keeps us waiting: ask how things are
export const BUSY_MAX_MS = 600_000; // then give up with CANCEL and failed/2
export const INCIDENT_WAIT_MS = 5_000; // ERROR 11 or STATE 0: wait for a TX_STATE that was overtaken
export const RESTART_GAP_MS = 30_000; // ERROR 11 or STATE 0 within this time after a TX_START are old news
export const HOLD_MS = 615_000; // ERROR 10: TX_START again this long after the one the node took (it counts 10 minutes from there)
export const OUT_DEAD_MS = 600_000; // the node does not answer QUERY at all: CANCEL and failed/6
/** Reason of "failed" when TX_START was refused again after the 10 minutes: whether the object arrived is not known. Same number as a timeout (6). */
export const RESULT_UNKNOWN: number = Reason.timeout;

const OP_TX_START = 0x03;
const OP_TX_DATA = 0x04;

export const STATE_NAMES: Readonly<Record<number, TransferStateName | undefined>> = {
  1: "accepted", 2: "in_progress", 3: "done", 4: "refused", 5: "cancelled", 6: "failed",
};

export function blockCount(size: number, blockLength: number): number {
  return Math.ceil(size / blockLength);
}

interface Run {
  xid: number; dest: string; meta: ObjectMeta; data: Uint8Array; digest: Uint8Array; total: number;
  state: TransferStateName; reason: number; done: number;
  starts: number; // TX_START frames sent; 0 while the link is down
  takenStart: number; // the TX_START the node took, as far as we know
  lastStart: number;
  since: number; // last sign of life of the transfer (TX_NEED, TX_STATE, STATE with our number)
  heard: number; // last frame of the node about us, STATE included
  queryAt: number;
  reacted: boolean; // TX_NEED or TX_STATE since the last TX_START
  seen: boolean; // the node showed the transfer at least once
  busySince: number | null; busyAt: number; // ERROR 2
  incidentAt: number | null; // ERROR 11 or STATE 0
  holding: boolean; holdTried: boolean; // ERROR 10
  announced: boolean; // "waiting" shown for a link that is down
}

const STARTS_MAX = 20; // after that the time of a busy node is not extended any more

export class Outgoing {
  blockLength = MAX_BLOCK;
  private run: Run | null = null;

  constructor(private readonly now: () => number) {}

  get xid(): number | null {
    return this.run ? this.run.xid : null;
  }

  progress(): TransferProgress | null {
    return this.run ? this.view(this.run) : null;
  }

  private view(r: Run): TransferProgress {
    return { direction: 0, xid: r.xid, peer: r.dest, state: r.state, reason: r.reason, done: r.done, total: r.total, meta: r.meta };
  }

  private show(r: Run, state: TransferStateName, reason = 0): TransferEffect {
    r.state = state;
    r.reason = reason;
    return { type: "progress", progress: this.view(r) };
  }

  private startFrame(r: Run): Uint8Array {
    const m = r.meta;
    return buildTxStart({ xid: r.xid, kind: m.kind, format: m.format, size: m.size, digest: r.digest, dest: r.dest, name: m.name });
  }

  /** TX_START goes out (again): the node has to show the transfer from here on. */
  private startNow(r: Run, now: number): TransferEffect {
    if (r.starts === 0) r.takenStart = now;
    r.starts += 1;
    r.lastStart = r.since = r.heard = now;
    r.reacted = false;
    r.incidentAt = null;
    return { type: "send", frame: this.startFrame(r) };
  }

  /** The node showed the transfer: every waiting state is over. */
  private life(r: Run, now: number): void {
    r.since = r.heard = now;
    r.takenStart = r.lastStart;
    r.seen = true;
    r.busySince = null;
    r.incidentAt = null;
    r.holding = false;
    r.holdTried = false;
  }

  /** Throws LinkError when the contract forbids a value; nothing is changed then. With the link down TX_START waits for STATE. */
  begin(xid: number, dest: string, meta: ObjectMeta, data: Uint8Array, digest: Uint8Array, linkDown: boolean): TransferEffect[] {
    const now = this.now();
    const r: Run = {
      xid, dest, meta, data: data.slice(), digest, total: blockCount(meta.size, meta.blockLength),
      state: "waiting", reason: 0, done: 0, starts: 0, takenStart: now, lastStart: now, since: now, heard: now,
      queryAt: Number.NEGATIVE_INFINITY, reacted: false, seen: false, busySince: null, busyAt: now, incidentAt: null,
      holding: false, holdTried: false, announced: linkDown,
    };
    this.startFrame(r); // refuses a value the contract forbids before anything is kept
    this.run = r;
    return linkDown ? [this.show(r, "waiting")] : [this.startNow(r, now), this.show(r, "waiting")];
  }

  /** CANCEL goes out whatever the node said: it may hold the transfer even after ERROR 2. */
  cancel(xid: number): TransferEffect[] {
    const r = this.run;
    if (!r || r.xid !== xid) return [];
    this.run = null;
    return [{ type: "send", frame: buildCancel(xid, 0) }, this.show(r, "cancelled", Reason.stoppedByUser)];
  }

  private fail(r: Run, reason: number, withCancel = false): TransferEffect[] {
    this.run = null;
    const cancel: TransferEffect[] = withCancel ? [{ type: "send", frame: buildCancel(r.xid, 0) }] : [];
    return [...cancel, this.show(r, "failed", reason)];
  }

  /** The node is another one now: the running transfer has failed, and the new node gets no CANCEL for it. */
  abort(xid: number, reason: number): TransferEffect[] {
    return this.run?.xid === xid ? this.fail(this.run, reason) : [];
  }

  onNeed(f: TxNeedFrame): TransferEffect[] {
    const r = this.run;
    if (f.xid < 1) return [];
    if (!r || r.xid !== f.xid) return [{ type: "send", frame: buildCancel(f.xid, 0) }];
    this.life(r, this.now());
    r.reacted = true;
    const out: TransferEffect[] = [];
    if (r.state === "waiting" || r.state === "accepted" || r.reason !== 0) out.push(this.show(r, "in_progress"));
    const bl = r.meta.blockLength;
    const last = Math.min(f.index + f.count, r.total);
    for (let i = f.index; i < last; i += 1) {
      out.push({ type: "send", frame: buildTxData(r.xid, i, r.data.subarray(i * bl, (i + 1) * bl)) });
    }
    return out;
  }

  onState(f: TxStateFrame): TransferEffect[] {
    const r = this.run;
    const name = STATE_NAMES[f.state];
    if (!r || r.xid !== f.xid || name === undefined) return [];
    this.life(r, this.now());
    r.reacted = true;
    r.done = Math.min(f.done, r.total);
    if (name === "done" || name === "refused" || name === "cancelled" || name === "failed") {
      this.run = null;
      if (name === "done") r.done = r.total;
    }
    return [this.show(r, name, f.reason)];
  }

  /** ERROR 11 or STATE 0: the node may have lost the transfer, or its TX_STATE is on the way. */
  private incident(r: Run, now: number): void {
    if (r.busySince !== null || r.holding || r.incidentAt !== null) return;
    if (r.starts > 0 && now - r.lastStart < RESTART_GAP_MS) return;
    r.incidentAt = now;
  }

  onError(f: ErrorFrame): TransferEffect[] {
    const r = this.run;
    if (!r || f.ref !== r.xid || (f.operation !== OP_TX_START && f.operation !== OP_TX_DATA)) return [];
    const now = this.now();
    if (f.operation === OP_TX_DATA) {
      if (f.reason === Reason.badFrame) return []; // asked twice, answered twice: only TX_STATE ends it
      if (f.reason === Reason.unknownTransfer) {
        this.incident(r, now);
        return [];
      }
      return this.fail(r, f.reason);
    }
    if (f.reason === Reason.busy) {
      if (r.reacted || r.busySince !== null) return []; // late, or the answer to a repeat
      r.busySince = r.busyAt = r.queryAt = now;
      r.incidentAt = null;
      return [this.show(r, "waiting", Reason.busy), { type: "send", frame: buildQuery() }];
    }
    if (f.reason === Reason.badFrame && (r.seen || r.starts > 1)) {
      // the node took this number before and the receiver still knows it: wait for the 10 minutes, then once more
      if (r.holdTried) return this.fail(r, RESULT_UNKNOWN);
      if (r.holding) return [];
      r.holding = true;
      r.busySince = r.incidentAt = null;
      return [this.show(r, "waiting")];
    }
    return this.fail(r, f.reason);
  }

  /** STATE of the node. `wasDown`: the link was down before this frame. A node that does not listen for MeshCom 5 ends the transfer. */
  onNodeState(f: StateFrame, wasDown: boolean): TransferEffect[] {
    if (f.blockLength >= 1 && f.blockLength <= MAX_BLOCK) this.blockLength = f.blockLength;
    const r = this.run;
    if (!r) return [];
    if (f.listen !== 5) return this.fail(r, Reason.notMc5);
    const now = this.now();
    if (wasDown) {
      r.announced = false;
      r.since = now;
      r.incidentAt = null;
      if (r.busySince !== null) r.busySince = r.busyAt = now; // the time the link was down does not count
    }
    r.heard = now;
    if (r.starts === 0) return [this.startNow(r, now)]; // the start that waited for the link
    if (f.txXid === r.xid) {
      const wasWaiting = r.busySince !== null || r.holding || r.state === "waiting" || r.reason !== 0;
      this.life(r, now);
      if (!wasWaiting) return [];
      const want: TransferStateName = !r.reacted ? "waiting" : r.state === "accepted" ? "accepted" : "in_progress";
      return r.state === want && r.reason === 0 ? [] : [this.show(r, want)];
    }
    if (r.busySince !== null) {
      // the node runs another transfer: wait. It runs none: now is the time for TX_START
      if (f.txXid !== 0) return [];
      r.takenStart = r.lastStart = r.since = now; // ERROR 2 refused the ones before
      r.starts += 1;
      if (r.starts <= STARTS_MAX) r.busySince = r.busyAt = now; // this one gets its full time
      return [{ type: "send", frame: this.startFrame(r) }];
    }
    this.incident(r, now);
    return [];
  }

  /** The link is down: say it once, no timer runs. */
  announceLost(): TransferEffect[] {
    const r = this.run;
    if (!r || r.announced) return [];
    r.announced = true;
    return [this.show(r, "waiting", r.reason)];
  }

  /** A clock that went back must not keep any of the times in the future. */
  private clamp(r: Run, now: number): void {
    r.takenStart = Math.min(r.takenStart, now);
    r.lastStart = Math.min(r.lastStart, now);
    r.since = Math.min(r.since, now);
    r.heard = Math.min(r.heard, now);
    r.queryAt = Math.min(r.queryAt, now);
    r.busyAt = Math.min(r.busyAt, now);
    if (r.busySince !== null) r.busySince = Math.min(r.busySince, now);
    if (r.incidentAt !== null) r.incidentAt = Math.min(r.incidentAt, now);
  }

  tick(): TransferEffect[] {
    const r = this.run;
    if (!r || r.starts === 0) return [];
    const now = this.now();
    this.clamp(r, now);
    if (r.holding) {
      if (now - r.takenStart < HOLD_MS) return [];
      r.holding = false;
      r.holdTried = true;
      return [this.startNow(r, now), this.show(r, "waiting")];
    }
    if (r.busySince !== null) {
      if (now - r.busySince >= BUSY_MAX_MS) return this.fail(r, Reason.busy, true);
      if (now - r.busyAt < BUSY_QUERY_MS) return [];
      r.busyAt = r.queryAt = now;
      return [{ type: "send", frame: buildQuery() }];
    }
    if (r.incidentAt !== null) {
      if (now - r.incidentAt < INCIDENT_WAIT_MS) return [];
      return [this.startNow(r, now), this.show(r, "waiting")];
    }
    if (now - r.heard >= OUT_DEAD_MS) return this.fail(r, Reason.timeout, true);
    if (now - r.since < (r.reacted ? OUT_SILENCE_MS : OUT_SILENCE_FIRST_MS) || now - r.queryAt < QUERY_GAP_MS) return [];
    r.queryAt = now;
    return [{ type: "send", frame: buildQuery() }];
  }
}
