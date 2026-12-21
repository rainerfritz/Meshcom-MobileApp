// What every part of the database shares: the driver, the clock, the limits, and one queue. All calls run one after
// the other, so a transaction never overlaps another statement of the same database (the plugin has one connection).
// The schema is made or upgraded before the first call; a failed attempt is tried again by the next call.
import type { Mc5Driver } from "./driver";
import { DAY_MS } from "./driver";
import { migrate, MIGRATIONS } from "./schema";
import type { MigrationStep } from "./schema";

export interface Mc5Limits {
  perSenderObjects: number; // objects one sender may start in 24 hours
  perSenderBytes: number; // and their size
  totalBytes: number; // objects of both directions and parts together
  keepObjectsMs: number;
  keepPartsMs: number; // parts without progress
  keepTombstonesMs: number;
  keepTextsMs: number; // as the main chat
  keepMarksMs: number;
  keepXidsMs: number;
}

export const DEFAULT_LIMITS: Mc5Limits = {
  perSenderObjects: 10, perSenderBytes: 250_000, totalBytes: 50_000_000, keepObjectsMs: 30 * DAY_MS,
  keepPartsMs: DAY_MS, keepTombstonesMs: DAY_MS, keepTextsMs: 3 * DAY_MS, keepMarksMs: 30 * DAY_MS,
  keepXidsMs: 3_600_000,
};

export class Mc5Core {
  private tail: Promise<void> = Promise.resolve();
  private ready: Promise<void> | null = null;
  private call = "";

  constructor(
    private readonly driver: Mc5Driver,
    readonly now: () => number,
    readonly limits: Mc5Limits = DEFAULT_LIMITS,
    private readonly steps: readonly MigrationStep[] = MIGRATIONS,
  ) {}

  /** Own callsign, put on objects that come in. Unknown ("") until the session has seen STATE. */
  setOwnCall(call: string): void {
    this.call = call;
  }

  ownCall(): string {
    return this.call;
  }

  /** fn runs alone. Never call serial() again inside fn. */
  serial<T>(fn: (d: Mc5Driver) => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      await this.ensureReady();
      return fn(this.driver);
    });
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }

  private ensureReady(): Promise<void> {
    if (this.ready === null) {
      const attempt = migrate(this.driver, this.steps).then(() => undefined);
      this.ready = attempt;
      attempt.catch(() => {
        if (this.ready === attempt) this.ready = null;
      });
    }
    return this.ready;
  }
}
