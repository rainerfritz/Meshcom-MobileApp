// Small bounded memories for the transfer state machine. Every entry has a time and a place in a queue: old entries
// leave by time (ttlMs) and, when more than `max` are held, the oldest leaves first. A clock that goes back never keeps
// an entry longer than ttlMs counted from the new time.

export class Recent<V> {
  private readonly items = new Map<string, { at: number; value: V }>();

  constructor(private readonly max: number, private readonly ttlMs: number) {}

  set(id: string, value: V, now: number): void {
    this.items.delete(id);
    this.items.set(id, { at: now, value });
    while (this.items.size > this.max) {
      const first = this.items.keys().next();
      if (first.done === true) break;
      this.items.delete(first.value);
    }
  }

  get(id: string, now: number): V | undefined {
    const e = this.items.get(id);
    if (e === undefined) return undefined;
    if (e.at > now) e.at = now;
    if (now - e.at >= this.ttlMs) {
      this.items.delete(id);
      return undefined;
    }
    return e.value;
  }

  has(id: string, now: number): boolean {
    return this.get(id, now) !== undefined;
  }

  delete(id: string): void {
    this.items.delete(id);
  }

  get size(): number {
    return this.items.size;
  }
}
