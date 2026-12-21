// Own objects in the database: stored with addSent() before TX_START goes out, then the state of the transfer follows.
// A failing or slow database never stops the transfer: the object is then simply not in the list (logged).
// A state counts as saved only after the write succeeded; a write that failed is tried again from the tick (every
// RETRY_MS, RETRIES_MAX times), so one failed write of "done" does not leave the database at "in progress".
import { guarded, reasonOf } from "./sessionGuard";
import type { Log } from "./sessionGuard";
import type { Mc5ObjectStore } from "./sessionTypes";
import type { ObjectMeta, TransferProgress } from "./types";

export const RETRY_MS = 5_000;
export const RETRIES_MAX = 20;

interface Rec {
  id: number | null;
  adding: boolean; // addSent() has not answered yet
  last: { state: string; reason: number } | null; // newest state seen
  saved: string; // newest state written (after success)
  queued: string; // newest state handed to the database
  inflight: number;
  failedAt: number | null;
  tries: number;
  chain: Promise<void>;
}

const TERMINAL = new Set(["done", "refused", "cancelled", "failed"]);
const keyOf = (s: { state: string; reason: number }): string => `${s.state}/${s.reason}`;

export class SentObjects {
  private readonly recs = new Map<number, Rec>();

  constructor(private readonly store: Mc5ObjectStore, private readonly log: Log, private readonly now: () => number) {}

  /** Before TX_START: the transfer is known from now on, its id follows when the database has answered. */
  async add(o: { xid: number; peer: string; ownCall: string; meta: ObjectMeta; data: Uint8Array }): Promise<number | null> {
    const rec: Rec = {
      id: null, adding: true, last: null, saved: "", queued: "", inflight: 0, failedAt: null, tries: 0, chain: Promise.resolve(),
    };
    this.recs.set(o.xid, rec);
    try {
      const stored = this.store.addSent(o);
      stored.then((id) => this.storedLate(o.xid, rec, id), () => undefined);
      rec.id = await guarded(() => stored);
    } catch (e) {
      this.log(4, `object not stored: ${reasonOf(e)}`);
    }
    rec.adding = false;
    this.flush(o.xid, rec);
    return rec.id;
  }

  /** The database answered after the time limit: the row exists, so it gets its state. */
  private storedLate(xid: number, rec: Rec, id: number): void {
    if (rec.adding || rec.id !== null) return; // in time
    rec.id = id;
    if (!this.recs.has(xid)) this.recs.set(xid, rec);
    this.flush(xid, rec);
  }

  /** An outgoing progress: the id of its object (null when it has none), and the state is written. */
  progress(p: TransferProgress): number | null {
    const rec = this.recs.get(p.xid);
    if (rec === undefined) return null;
    if (TERMINAL.has(p.state)) rec.tries = 0; // the state that matters gets all its tries
    rec.last = { state: p.state, reason: p.reason };
    this.flush(p.xid, rec);
    return rec.id;
  }

  /** The transfer is over without a final state having been seen: this one is written (a state that was seen stays). */
  end(xid: number, state: TransferProgress["state"], reason: number): void {
    const rec = this.recs.get(xid);
    if (rec === undefined || (rec.last !== null && TERMINAL.has(rec.last.state))) return;
    rec.last = { state, reason };
    this.flush(xid, rec);
  }

  /** Every second: a write that failed is tried again. */
  tick(): void {
    const now = this.now();
    for (const [xid, rec] of this.recs) {
      if (rec.failedAt === null || rec.inflight > 0) continue;
      rec.failedAt = Math.min(rec.failedAt, now);
      this.flush(xid, rec);
    }
  }

  private flush(xid: number, rec: Rec): void {
    const last = rec.last;
    if (last === null) return;
    if (rec.id === null) {
      if (TERMINAL.has(last.state) && !rec.adding) this.recs.delete(xid); // nothing to write for it
      return;
    }
    const key = keyOf(last);
    if (key === rec.queued) return;
    if (rec.failedAt !== null && this.now() - rec.failedAt < RETRY_MS) return; // tick() tries again
    rec.queued = key;
    rec.failedAt = null;
    this.write(xid, rec, rec.id, last, key);
  }

  private write(xid: number, rec: Rec, id: number, last: { state: string; reason: number }, key: string): void {
    const state = last.state as TransferProgress["state"];
    rec.inflight += 1;
    rec.chain = rec.chain
      .then(() => guarded(() => this.store.setSentState(id, state, last.reason)))
      .then(() => {
        rec.saved = key;
        rec.tries = 0;
        rec.failedAt = null;
      })
      .catch((e: unknown) => {
        this.log(4, `object state not stored: ${reasonOf(e)}`);
        rec.queued = rec.saved;
        rec.failedAt = this.now();
        rec.tries += 1;
      })
      .then(() => {
        rec.inflight -= 1;
        this.settle(xid, rec);
      });
  }

  /** A record goes when its final state is written, or when the database does not take it after RETRIES_MAX tries. */
  private settle(xid: number, rec: Rec): void {
    if (rec.inflight > 0 || rec.last === null) return;
    if (TERMINAL.has(rec.last.state) && rec.saved === keyOf(rec.last)) this.recs.delete(xid);
    else if (TERMINAL.has(rec.last.state) && rec.tries >= RETRIES_MAX) {
      this.log(4, "object state given up");
      this.recs.delete(xid);
    }
  }

  /** After an app start. */
  async failRunning(): Promise<void> {
    const fn = this.store.failRunning;
    if (fn === undefined) return;
    try {
      await guarded(() => fn.call(this.store));
    } catch (e) {
      this.log(4, `running objects not marked: ${reasonOf(e)}`);
    }
  }
}
