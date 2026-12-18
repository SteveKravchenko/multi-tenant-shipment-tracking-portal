import { type Db } from '../db/prisma';

/**
 * A database lease that only one process can hold at a time. Unlike a session-level
 * advisory lock, it works with a connection pool and survives a crashed holder (the lease
 * simply expires).
 */
export class JobLeases {
  constructor(private readonly db: Db) {}

  async acquire(name: string, holder: string, ttlMs: number): Promise<boolean> {
    const rows = await this.db.$queryRaw<{ holder: string }[]>`
      INSERT INTO job_leases (name, holder, expires_at)
      VALUES (${name}, ${holder}, now() + ${ttlMs} * interval '1 millisecond')
      ON CONFLICT (name) DO UPDATE
        SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
        WHERE job_leases.expires_at < now() OR job_leases.holder = EXCLUDED.holder
      RETURNING holder`;
    return rows.length === 1 && rows[0]!.holder === holder;
  }

  async release(name: string, holder: string): Promise<void> {
    await this.db.$executeRaw`DELETE FROM job_leases WHERE name = ${name} AND holder = ${holder}`;
  }
}
