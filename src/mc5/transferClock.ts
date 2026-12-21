// Time as the app lives it. A phone stops the app for minutes or hours and the clock on the wall goes on: without this
// every time limit would be over at the first tick after the sleep, before the frames that waited are read. Time between
// two ticks counts at most STEP_MAX_MS. A clock that is set back counts as no time at all.
export const STEP_MAX_MS = 5_000;

export class AwakeClock {
  private base = 0;
  private last: number;

  constructor(private readonly wall: () => number) {
    this.last = wall();
  }

  private step(): number {
    return Math.max(0, Math.min(this.wall() - this.last, STEP_MAX_MS));
  }

  readonly now = (): number => this.base + this.step();

  /** Called by every tick(). */
  tick(): void {
    this.base += this.step();
    this.last = this.wall();
  }
}
