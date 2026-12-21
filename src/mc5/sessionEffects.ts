// What the session does with the effects of the transfer logic: frames to the queue, progress to the objects and the events,
// stored objects to the events (once each). While a start() waits for addSent() the effects of other transfer calls that carry
// TX_START or TX_DATA are held back (`holding`).
import { reasonOf, safe } from "./sessionGuard";
import type { Log } from "./sessionGuard";
import { isTxFrame, xidOfFrame } from "./sessionQueue";
import type { SentObjects } from "./sessionObjects";
import type { Mc5Events } from "./sessionTypes";
import type { SendQueue } from "./sessionQueue";
import type { TransferEffect, TransferProgress } from "./types";

const STORED_KEEP = 256;
const TERMINAL = new Set(["done", "refused", "cancelled", "failed"]);

export interface EffectsOptions {
  queue: SendQueue;
  objects: SentObjects;
  events: Pick<Mc5Events, "transfer" | "stored">;
  log: Log;
  /** A frame of the transfer logic, made for the link of `epoch`. */
  put(frame: Uint8Array, epoch: number): boolean;
}

export class TransferEffects {
  holding = 0;
  private readonly stored = new Set<number>();
  private readonly inIds = new Map<string, number>();

  constructor(private readonly o: EffectsOptions) {}

  /** Applies the promises as each one settles. */
  parts(parts: Promise<TransferEffect[]>[], epoch: number): void {
    for (const p of parts) {
      p.then((effects) => this.apply(effects, epoch, false), (e: unknown) => this.o.log(4, `transfer step failed: ${reasonOf(e)}`));
    }
  }

  /** `own`: the effects of the call that holds the start back (cancel, start itself). */
  apply(effects: TransferEffect[], epoch: number, own: boolean): void {
    for (const e of effects) {
      try {
        if (e.type === "send") {
          if (own || this.holding === 0 || !isTxFrame(e.frame)) this.o.put(e.frame, epoch);
        } else if (e.type === "progress") this.onProgress(e.progress);
        else this.onStored(e);
      } catch (err) {
        this.o.log(4, `effect not applied: ${reasonOf(err)}`);
      }
    }
  }

  private onProgress(p: TransferProgress): void {
    let id: number | null = null;
    if (p.direction === 0) {
      id = this.o.objects.progress(p);
      if (TERMINAL.has(p.state)) this.o.queue.dropIf((f) => isTxFrame(f) && xidOfFrame(f) === p.xid);
    } else id = this.inIds.get(`${p.peer}:${p.xid}`) ?? null;
    safe(this.o.log, "event transfer", () => this.o.events.transfer(p, id));
  }

  private onStored(e: Extract<TransferEffect, { type: "stored" }>): void {
    if (this.stored.has(e.objectId)) return; // the same object can be reported again
    this.stored.add(e.objectId);
    if (this.stored.size > STORED_KEEP) this.stored.delete(this.stored.values().next().value as number);
    this.inIds.set(`${e.key.sender}:${e.key.xid}`, e.objectId);
    if (this.inIds.size > STORED_KEEP) this.inIds.delete(this.inIds.keys().next().value as string);
    safe(this.o.log, "event stored", () => this.o.events.stored({ objectId: e.objectId, key: e.key, meta: e.meta }));
  }
}
