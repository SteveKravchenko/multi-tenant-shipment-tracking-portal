/**
 * Sliding-window limiter: at most `perMinute` calls in any rolling 60 seconds. (A token
 * bucket would allow a full burst plus a full refill inside one minute, which the TMS would
 * answer with 429s.) Callers are served in order.
 */
export class SlidingWindowLimiter {
  private readonly calls: number[] = [];
  private pausedUntil = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    readonly perMinute: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    if (perMinute < 1) throw new Error('perMinute must be at least 1');
  }

  acquire(): Promise<void> {
    const turn = this.chain.then(() => this.take());
    this.chain = turn.catch(() => undefined);
    return turn;
  }

  /** Stop all calls for `ms` (used when the TMS answers 429 with Retry-After). */
  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
  }

  private async take(): Promise<void> {
    for (;;) {
      const t = this.now();
      if (t < this.pausedUntil) {
        await this.sleep(this.pausedUntil - t);
        continue;
      }
      while (this.calls.length && this.calls[0]! <= t - 60_000) this.calls.shift();
      if (this.calls.length < this.perMinute) {
        this.calls.push(t);
        return;
      }
      await this.sleep(this.calls[0]! + 60_000 - t + 1);
    }
  }
}
