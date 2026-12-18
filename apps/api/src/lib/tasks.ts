import { type Logger } from '../logger';

/**
 * Runs work after the response has been sent (for example, sending a reset email), so that
 * response times do not reveal whether an email address has an account. Tests call
 * `drain()` to wait for the work to finish.
 */
export class BackgroundTasks {
  private pending = new Set<Promise<void>>();

  constructor(private readonly logger: Logger) {}

  run(name: string, fn: () => Promise<unknown>): void {
    const p: Promise<void> = Promise.resolve()
      .then(fn)
      .then(
        () => undefined,
        (err: unknown) => {
          this.logger.error({ err, task: name }, 'background task failed');
        },
      )
      .finally(() => {
        this.pending.delete(p);
      });
    this.pending.add(p);
  }

  async drain(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }
}
