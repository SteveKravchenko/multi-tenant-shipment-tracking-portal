import { describe, expect, it } from 'vitest';
import { SlidingWindowLimiter } from './rate-limiter';

function fakeClock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    get time() {
      return t;
    },
  };
}

describe('SlidingWindowLimiter', () => {
  it('never allows more than N calls in any rolling minute', async () => {
    const clock = fakeClock();
    const limiter = new SlidingWindowLimiter(45, clock.now, clock.sleep);
    const stamps: number[] = [];
    for (let i = 0; i < 200; i++) {
      await limiter.acquire();
      stamps.push(clock.time);
    }
    for (let i = 0; i < stamps.length; i++) {
      const inWindow = stamps.filter((s) => s > stamps[i]! - 60_000 && s <= stamps[i]!).length;
      expect(inWindow).toBeLessThanOrEqual(45);
    }
  });

  it('waits out a pause (Retry-After)', async () => {
    const clock = fakeClock();
    const limiter = new SlidingWindowLimiter(60, clock.now, clock.sleep);
    const start = clock.time;
    limiter.pause(7_000);
    await limiter.acquire();
    expect(clock.time - start).toBeGreaterThanOrEqual(7_000);
  });

  it('serves concurrent callers in order', async () => {
    const clock = fakeClock();
    const limiter = new SlidingWindowLimiter(2, clock.now, clock.sleep);
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4].map((n) => limiter.acquire().then(() => order.push(n))));
    expect(order).toEqual([1, 2, 3, 4]);
  });
});
