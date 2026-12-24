import { hostname } from "node:os";
import type { FastifyBaseLogger } from "fastify";
import type { Db, Queryable } from "../db/pool.js";
import { SharedDatabase } from "../db/shared.js";

export interface EnqueueOptions {
  runAt?: Date;
  /** Jobs sharing a group can be cancelled together (e.g. a booking's reminders). */
  groupKey?: string;
  maxAttempts?: number;
}

/** Adds a job; call with the transaction client to make it part of the same commit. */
export async function enqueue(
  q: Queryable,
  kind: string,
  payload: unknown,
  opts: EnqueueOptions = {},
): Promise<void> {
  await q.query(
    "INSERT INTO jobs (kind, payload, run_at, group_key, max_attempts) VALUES ($1, $2, COALESCE($3, now()), $4, $5)",
    [
      kind,
      JSON.stringify(payload),
      opts.runAt ?? null,
      opts.groupKey ?? null,
      opts.maxAttempts ?? 8,
    ],
  );
}

/** Drops pending jobs of a group, e.g. reminders of a cancelled booking. */
export async function cancelGroup(q: Queryable, groupKey: string, kind?: string): Promise<void> {
  await q.query(
    `UPDATE jobs SET failed_at = now(), last_error = 'cancelled'
      WHERE group_key = $1 AND done_at IS NULL AND failed_at IS NULL AND ($2::text IS NULL OR kind = $2)`,
    [groupKey, kind ?? null],
  );
}

/** Thrown by a handler that has to wait: the job keeps its attempts. */
export class RetryLater extends Error {
  constructor(
    message: string,
    readonly seconds: number,
  ) {
    super(message);
  }
}

export interface JobContext {
  /** The first one is 1. */
  attempt: number;
  lastAttempt: boolean;
  log: FastifyBaseLogger;
}
export type JobHandler<P = unknown> = (payload: P, ctx: JobContext) => Promise<void>;

/** Shared service: how many workspaces a worker serves together, and for how long each. */
const WORKSPACES_AT_ONCE = 5;
const TURN_MS = 5000;

interface JobRow {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

/**
 * Polling worker over the `jobs` table. Rows are claimed with FOR UPDATE SKIP
 * LOCKED and leased for five minutes, so several replicas can run workers and a
 * crashed worker's jobs are retried. Failures back off exponentially.
 */
export class JobWorker {
  private readonly handlers = new Map<string, JobHandler>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private readonly id = `${hostname()}:${process.pid}`;
  onResult: ((kind: string, ok: boolean) => void) | undefined;

  constructor(
    private readonly db: Db,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** The handler declares the payload shape that enqueue() wrote for this kind. */
  register<P>(kind: string, handler: JobHandler<P>): void {
    this.handlers.set(kind, handler as JobHandler);
  }

  start(intervalMs = 2000): void {
    const tick = async () => {
      try {
        while ((await this.runOnce()) > 0) {
          // drain everything that is due before sleeping
        }
      } catch (err) {
        this.log.error({ err }, "job worker tick failed");
      } finally {
        if (this.running) this.timer = setTimeout(tick, intervalMs);
      }
    };
    this.running = true;
    this.timer = setTimeout(tick, 0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Claims and runs one batch of due jobs; returns how many ran. */
  async runOnce(batch = 20): Promise<number> {
    const db = this.db;
    if (!(db instanceof SharedDatabase)) return this.claim(batch);
    const due = await db.due(batch);
    const turn = async () => {
      let count = 0;
      for (let next = due.shift(); next; next = due.shift())
        count += await db.run(next.id, () => this.turn(batch));
      return count;
    };
    const counts = await Promise.all(Array.from({ length: WORKSPACES_AT_ONCE }, turn));
    return counts.reduce((a, b) => a + b, 0);
  }

  /** One workspace's jobs, one at a time and for a few seconds: slow ones must not hold up others. */
  private async turn(batch: number): Promise<number> {
    const end = Date.now() + TURN_MS;
    let count = 0;
    while (count < batch && Date.now() < end && (await this.claim(1))) count++;
    return count;
  }

  private async claim(batch: number) {
    const { rows } = await this.db.query<JobRow>(
      `UPDATE jobs SET locked_until = now() + interval '5 minutes', attempts = attempts + 1
        WHERE id IN (
          SELECT id FROM jobs
           WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= now()
             AND (locked_until IS NULL OR locked_until < now())
           ORDER BY run_at
           LIMIT $1
           FOR UPDATE SKIP LOCKED)
        RETURNING id, kind, payload, attempts, max_attempts`,
      [batch],
    );
    for (const job of rows) await this.execute(job);
    return rows.length;
  }

  /** Test helper: runs jobs until none are due. */
  async drain(): Promise<void> {
    for (let i = 0; i < 50 && (await this.runOnce()) > 0; i++) {
      // keep going: handlers may enqueue follow-up jobs
    }
  }

  private async execute(job: JobRow): Promise<void> {
    const handler = this.handlers.get(job.kind);
    try {
      if (!handler) throw new Error(`no handler for job kind ${job.kind}`);
      await handler(job.payload, {
        attempt: job.attempts,
        lastAttempt: job.attempts >= job.max_attempts,
        log: this.log,
      });
      await this.db.query(
        "UPDATE jobs SET done_at = now(), locked_until = NULL, last_error = NULL WHERE id = $1",
        [job.id],
      );
      this.onResult?.(job.kind, true);
    } catch (err) {
      if (err instanceof RetryLater) {
        await this.db.query(
          `UPDATE jobs SET locked_until = NULL, last_error = $2, attempts = attempts - 1,
                  run_at = now() + make_interval(secs => $3) WHERE id = $1`,
          [job.id, err.message, err.seconds],
        );
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      const final = job.attempts >= job.max_attempts;
      this.log.warn(
        {
          jobId: job.id,
          kind: job.kind,
          attempt: job.attempts,
          final,
          worker: this.id,
          err: message,
        },
        "job failed",
      );
      await this.db.query(
        `UPDATE jobs SET locked_until = NULL, last_error = $2,
                failed_at = CASE WHEN $3 THEN now() END,
                run_at = now() + make_interval(secs => $4)
          WHERE id = $1`,
        [job.id, message.slice(0, 2000), final, Math.min(30 * 2 ** job.attempts, 6 * 3600)],
      );
      this.onResult?.(job.kind, false);
    }
  }
}
