/** A small FIFO counting semaphore for bounding in-process work. */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error("Semaphore limit must be a positive integer.");
  }

  /** Slots free right now, not counting callers already waiting. */
  get available(): number {
    return Math.max(0, this.limit - this.active - this.waiters.length);
  }

  get pending(): number {
    return this.waiters.length;
  }

  /** Resolves with a release function once a slot is free. Calling release more than once is harmless. */
  async acquire(): Promise<() => void> {
    if (this.active < this.limit && this.waiters.length === 0) {
      this.active += 1;
    } else {
      // The releasing caller hands its slot straight to us, so `active` stays the same.
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) next();
      else this.active -= 1;
    };
  }
}
