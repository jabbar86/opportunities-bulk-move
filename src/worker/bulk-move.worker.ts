import { Inject, Injectable, Logger } from '@nestjs/common';
import { BulkJobRunner } from '../bulk-moves/services/bulk-job-runner.service.js';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../config/bulk-move.config.js';

// Polls for due jobs and runs them one unit at a time until stopped.
@Injectable()
export class BulkMoveWorker {
  private readonly logger = new Logger(BulkMoveWorker.name);
  private stopping = false;
  private wakeUp: (() => void) | undefined;

  constructor(
    private readonly runner: BulkJobRunner,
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
        await this.sleep(this.config.pollIntervalMs);
      }
    }
    this.logger.log('Stopped');
  }

  // Lets the current unit of work finish, then ends run().
  stop(): void {
    this.stopping = true;
    this.wakeUp?.();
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
