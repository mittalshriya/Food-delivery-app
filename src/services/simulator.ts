import type { Ctx } from '../ctx.js';
import { advanceAllDue } from './orders.js';

/**
 * Drives order transitions. The timer exists only while active orders exist, so an idle
 * app lets a serverless database sleep. Reads also catch up lazily, so a restart loses nothing.
 */
export class Simulator {
  private timer: NodeJS.Timeout | null = null;
  private dueAt = Infinity;
  private stopped = false;
  private running: Promise<void> | null = null;
  constructor(private readonly getCtx: () => Ctx) {}

  get active(): boolean { return this.timer !== null; }

  /** Makes sure the timer fires for the earliest transition of any order. Call it whenever an order is added. */
  kick(): void {
    if (!this.stopped) void this.schedule();
  }

  private arm(at: number): void {
    // Keep a timer that is already early enough; otherwise a new order would wait behind an older, slower one.
    if (this.stopped || (this.timer && this.dueAt <= at)) return;
    if (this.timer) clearTimeout(this.timer);
    this.dueAt = at;
    this.timer = setTimeout(() => {
      this.clear();
      this.running = this.tick().finally(() => { this.running = null; });
    }, Math.min(2_000_000_000, Math.max(50, at - this.getCtx().now())));
    this.timer.unref();
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dueAt = Infinity;
  }

  /** A failed query must not end the simulation: look again shortly. */
  private retry(e: unknown): void {
    if (this.stopped) return;
    console.error('simulator: database error, trying again:', e instanceof Error ? e.message : 'unknown');
    const ctx = this.getCtx();
    this.arm(ctx.now() + ctx.config.simRetryMs);
  }

  private async schedule(): Promise<void> {
    try {
      const r = await this.getCtx().db.query<{ n: number | null }>('SELECT min(next_transition_at) AS n FROM orders WHERE next_transition_at IS NOT NULL');
      const next = r.rows[0]?.n ?? null;
      if (next !== null) this.arm(next);
    } catch (e) { this.retry(e); }
  }

  /** Advances all due orders now, then schedules the next wake-up if any order is still active. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    this.clear();
    try {
      const { nextAt } = await advanceAllDue(this.getCtx());
      if (nextAt !== null) this.arm(nextAt);
    } catch (e) { this.retry(e); }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clear();
    await this.running;
  }
}
