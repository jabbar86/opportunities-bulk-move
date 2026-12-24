import { Inject, Injectable, Logger } from '@nestjs/common';
import { BulkJobQueue } from '../bulk-moves/services/bulk-job-queue.service.js';
import { BulkJobRunner } from '../bulk-moves/services/bulk-job-runner.service.js';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../config/bulk-move.config.js';

// Shortest idle sleep, so a job that is due but momentarily unclaimable
// (another worker just took it) can't make the loop spin.
const MIN_SLEEP_MS = 10;

// Polls for due jobs and runs them one unit at a time until stopped.
@Injectable()
export class BulkMoveWorker {
  private readonly logger = new Logger(BulkMoveWorker.name);
  private stopping = false;
  private wakeUp: (() => void) | undefined;

  constructor(
    private readonly runner: BulkJobRunner,
    private readonly queue: BulkJobQueue,
    @Inject(BULK_MOVE_CONFIG) private readonly config: BulkMoveConfig,
  ) {}

  async run(): Promise<void> {
    this.logger.log(`Started; polling every ${this.config.pollIntervalMs}ms`);
    while (!this.stopping) {
      let worked = false;
      try {
        worked = await this.runner.runOnce();
      } catch (error) {
        // A failure outside a job (e.g. the database is unreachable): log it
        // and keep polling rather than exit.
        this.logger.error(
          `Worker loop error: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!worked && !this.stopping) {
        await this.sleep(await this.idleDelayMs());
      }
    }
    this.logger.log('Stopped');
  }

  // Lets the current unit of work finish, then ends run().
  stop(): void {
    this.stopping = true;
    this.wakeUp?.();
  }

  // Sleeps until the next job is due, at most one poll interval. Without
  // this, a job paused for BULK_CHUNK_PAUSE_MS between chunks would wait a
  // whole poll interval instead.
  private async idleDelayMs(): Promise<number> {
    const poll = this.config.pollIntervalMs;
    try {
      const due = await this.queue.nextDueInMs();
      return due === null
        ? poll
        : Math.min(poll, Math.max(MIN_SLEEP_MS, Math.ceil(due)));
    } catch {
      return poll;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wakeUp = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
