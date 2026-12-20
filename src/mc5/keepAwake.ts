// Keeps the phone awake while an object transfer runs (either direction), so a long transfer is not cut by the screen lock.
// Wiring: events.transfer of the session -> guard.onTransfer(p); the link -> guard.linkChanged(up); once a second
// guard.tick(); after session.stop() -> guard.stop(), and tick() goes on until guard.settled.
// The screen is held only while a transfer was heard from lately and the link is not down for long: with the link down
// no final state of a transfer comes. Plugin errors and missing support are swallowed: a phone that cannot stay awake
// still transfers, only slower in the background. The calls never overlap and are never doubled; when the wish changes
// while a call runs, the last wish wins. A failed call is tried again with growing distance; after a call that did not
// answer in time the state is unknown, so the wish is sent again whatever it is.
import { TimeoutError, guarded } from "./sessionGuard";
import type { TransferProgress } from "./types";

export interface KeepAwakePlugin {
  keepAwake(): Promise<void>;
  allowSleep(): Promise<void>;
}

const ENDED = new Set(["done", "refused", "cancelled", "failed"]);

export const LINK_DOWN_MS = 60_000;
export const SILENT_MS = 10 * 60_000;
export const RETRY_FIRST_MS = 5_000;
export const RETRY_LAST_MS = 60_000;
const GIVE_UP_AFTER_STOP = 10;

export class KeepAwakeGuard {
  private want = false;
  private derived = false;
  private on: boolean | null = false; // null: unknown, a call did not answer in time
  private busy = false;
  private done: Promise<void> = Promise.resolve();
  private readonly running = new Map<string, number>(); // transfer -> when it was heard from last
  private downSince: number | null = null;
  private retryAt = 0;
  private delay = RETRY_FIRST_MS;
  private fails = 0;
  private stopped = false;

  constructor(private readonly plugin: KeepAwakePlugin | null | undefined, private readonly now: () => number = () => Date.now()) {}

  /** Progress of the session: awake while at least one transfer has not ended and was heard from lately. */
  onTransfer(p: TransferProgress): void {
    const key = `${p.direction}:${p.xid}`;
    this.stopped = false;
    if (ENDED.has(p.state)) this.running.delete(key);
    else this.running.set(key, this.now());
    this.update();
  }

  /** The link to the node went up or down. Down for LINK_DOWN_MS: sleep is allowed, whatever is noted as running. */
  linkChanged(up: boolean): void {
    if (up) {
      this.downSince = null;
      const t = this.now();
      for (const key of this.running.keys()) this.running.set(key, t); // time with the link down is not silence
    } else this.downSince ??= this.now();
    this.update();
  }

  /** Once a second: the passing of time (link down, silence) and the next try of a failed call. */
  tick(): void {
    this.update();
    this.retryAt = Math.min(this.retryAt, this.now() + RETRY_LAST_MS);
    if (this.busy || this.want === this.on || this.now() < this.retryAt) return;
    if (this.stopped && this.fails >= GIVE_UP_AFTER_STOP) return;
    this.done = this.drain();
  }

  stop(): void {
    this.running.clear();
    this.downSince = null;
    this.derived = false;
    this.stopped = true;
    this.fails = 0;
    this.restart();
    void this.set(false);
  }

  /** Nothing left to do: the plugin has the last wish, or after stop() it was tried often enough. */
  get settled(): boolean {
    return !this.busy && (this.want === this.on || (this.stopped && this.fails >= GIVE_UP_AFTER_STOP));
  }

  /** Resolves when the plugin has caught up with the newest wish (or the call failed; tick() tries again). */
  set(active: boolean): Promise<void> {
    if (active !== this.want) this.restart();
    this.want = active;
    if (!this.busy && this.now() >= this.retryAt) this.done = this.drain();
    return this.done;
  }

  private restart(): void {
    this.retryAt = 0;
    this.delay = RETRY_FIRST_MS;
  }

  private update(): void {
    const wish = this.wished();
    if (wish === this.derived) return;
    this.derived = wish;
    void this.set(wish);
  }

  private wished(): boolean {
    const t = this.now();
    // a clock that was set back: the limits start anew instead of growing by the step
    if (this.downSince !== null) this.downSince = Math.min(this.downSince, t);
    for (const [key, heard] of this.running) if (heard > t) this.running.set(key, t);
    if (this.downSince !== null) return this.running.size > 0 && t - this.downSince < LINK_DOWN_MS;
    for (const [key, heard] of this.running) if (t - heard >= SILENT_MS) this.running.delete(key);
    return this.running.size > 0;
  }

  private async drain(): Promise<void> {
    this.busy = true;
    try {
      while (this.want !== this.on) {
        const target = this.want;
        try {
          const plugin = this.plugin;
          await guarded(() => (target ? plugin?.keepAwake() : plugin?.allowSleep()) ?? Promise.resolve());
          this.on = target;
          this.fails = 0;
          this.restart();
        } catch (e) {
          if (e instanceof TimeoutError) this.on = null; // it may have worked after all
          this.retryAt = this.now() + this.delay;
          this.delay = Math.min(this.delay * 2, RETRY_LAST_MS);
          this.fails += 1;
          return; // not supported or refused: tick() tries again later
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
