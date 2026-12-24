import { Injectable, Logger } from '@nestjs/common';
import type { ClaimedJob } from '../interfaces/claimed-job.interface.js';
import { PermanentJobError } from '../utils/permanent-job-error.js';
import { BulkJobQueue } from './bulk-job-queue.service.js';
import { ChunkService } from './chunk.service.js';
import { SnapshotService } from './snapshot.service.js';

// Does one unit of work: claim a due job, advance it one step, release it.
// Small units keep every transaction short and let any worker pick up where
// another left off.
@Injectable()
export class BulkJobRunner {
  private readonly logger = new Logger(BulkJobRunner.name);

  constructor(
    private readonly queue: BulkJobQueue,
    private readonly snapshots: SnapshotService,
    private readonly chunks: ChunkService,
  ) {}

  // Returns false when no job was due, so the caller can back off.
  async runOnce(onlyWorkspacesPid?: string): Promise<boolean> {
    const job = await this.queue.claim(onlyWorkspacesPid);
    if (!job) {
      return false;
    }
    try {
      await this.advance(job);
    } catch (error) {
      await this.handleFailure(job, error);
    }
    return true;
  }

  private async advance(job: ClaimedJob): Promise<void> {
    if (job.status === 'snapshotting') {
      const started = Date.now();
      const outcome = await this.snapshots.build(job);
      if (outcome.kind === 'lost_lease') {
        this.logger.warn(`Lost the lease on job ${job.bulkJobsPid}`);
      } else {
        this.logger.log(
          `Job ${job.bulkJobsPid}: snapshot of ${outcome.total} in ${Date.now() - started}ms`,
        );
      }
      return;
    }
    if (job.status === 'running') {
      const outcome = await this.chunks.process(job);
      if (outcome.kind === 'lost_lease') {
        this.logger.warn(`Lost the lease on job ${job.bulkJobsPid}`);
      } else if (outcome.completed) {
        this.logger.log(`Job ${job.bulkJobsPid}: completed`);
      }
      return;
    }
    throw new Error(`No handler for jobs in status ${job.status}`);
  }

  private async handleFailure(job: ClaimedJob, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof PermanentJobError) {
      this.logger.warn(`Job ${job.bulkJobsPid} failed: ${message}`);
      await this.queue.fail(job, message);
      return;
    }
    this.logger.error(
      `Job ${job.bulkJobsPid} attempt ${job.failedAttempts + 1} failed: ${message}`,
    );
    await this.queue.recordFailure(job, message);
  }
}
