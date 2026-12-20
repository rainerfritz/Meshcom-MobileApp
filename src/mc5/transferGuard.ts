// Time limit for the asynchronous calls of the transfer state machine, and the queue that keeps them in order.
// There are no timers here: the limit is counted with now() and checked by expire(), which tick() calls. A call that
// does not answer within STORE_LIMIT_MS is a failure for its caller; a result that comes later is dropped.
import type { BlockStore, XidStore } from "./types";

export const STORE_LIMIT_MS = 10_000;

export class StoreTimeout extends Error {
  constructor() {
    super("store did not answer in time");
    this.name = "StoreTimeout";
  }
}

interface Slot { at: number; fail: (e: Error) => void }

export class Guard {
  private readonly open = new Set<Slot>();

  constructor(private readonly now: () => number) {}

  run<T>(call: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const slot: Slot = { at: this.now(), fail: reject };
      this.open.add(slot);
      let p: Promise<T>;
      try {
        p = call();
      } catch (e) {
        this.open.delete(slot);
        reject(e);
        return;
      }
      p.then(
        (v) => { this.open.delete(slot); resolve(v); },
        (e: unknown) => { this.open.delete(slot); reject(e); },
      );
    });
  }

  /** Fails every call that has waited STORE_LIMIT_MS. A clock that went back counts from the new time. */
  expire(): void {
    const now = this.now();
    for (const slot of Array.from(this.open)) {
      if (slot.at > now) slot.at = now;
      if (now - slot.at >= STORE_LIMIT_MS) {
        this.open.delete(slot);
        slot.fail(new StoreTimeout());
      }
    }
  }
}

export function guardStore(store: BlockStore, guard: Guard): BlockStore {
  return {
    open: (key, meta) => guard.run(() => store.open(key, meta)),
    put: (key, index, data) => guard.run(() => store.put(key, index, data)),
    finish: (key) => guard.run(() => store.finish(key)),
    drop: (key) => guard.run(() => store.drop(key)),
  };
}

export function guardXids(xids: XidStore, guard: Guard): XidStore {
  return {
    recent: (sinceMs) => guard.run(() => xids.recent(sinceMs)),
    add: (xid, atMs) => guard.run(() => xids.add(xid, atMs)),
  };
}

/** Jobs one after the other. busy is true while one is queued or running. */
export class Queue {
  private chain: Promise<unknown> = Promise.resolve();
  private depth = 0;

  get busy(): boolean {
    return this.depth > 0;
  }

  run<T>(job: () => Promise<T> | T): Promise<T> {
    this.depth += 1;
    const result = this.chain.then(job);
    const settled = (): void => { this.depth -= 1; };
    this.chain = result.then(settled, settled);
    return result;
  }
}
