import { describe, expect, it } from "vitest";
import { Semaphore } from "./semaphore";

describe("Semaphore", () => {
  it("never runs more than the limit at once and serves waiters in order", async () => {
    const slots = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const task = async (n: number) => {
      const release = await slots.acquire();
      running += 1;
      peak = Math.max(peak, running);
      order.push(n);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      release();
    };
    await Promise.all([1, 2, 3, 4, 5].map(task));
    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
    expect(slots.available).toBe(2);
  });

  it("ignores a double release", async () => {
    const slots = new Semaphore(1);
    const release = await slots.acquire();
    release();
    release();
    expect(slots.available).toBe(1);
  });

  it("reports waiting callers", async () => {
    const slots = new Semaphore(1);
    const release = await slots.acquire();
    const waiting = slots.acquire();
    expect(slots.available).toBe(0);
    expect(slots.pending).toBe(1);
    release();
    (await waiting)();
    expect(slots.available).toBe(1);
  });
});
