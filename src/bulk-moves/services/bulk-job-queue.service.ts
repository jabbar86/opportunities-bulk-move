import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../../config/bulk-move.config.js';
import type { BulkJobStatus } from '../../database/entities/bulk-job.entity.js';
import {
  postgresErrorCode,
  queryRows,
  UNIQUE_VIOLATION,
} from '../../database/postgres.js';
import type { BulkMoveFilter } from '../interfaces/bulk-move-filter.interface.js';
import type { ClaimedJob } from '../interfaces/claimed-job.interface.js';

interface JobRow {
  bulk_jobs_pid: string;
  workspaces_pid: string;
  status: BulkJobStatus;
  filter: BulkMoveFilter;
  target_stages_pid: string;
  total: number | null;
  cursor_seq: number;
  lease_epoch: number;
  failed_attempts: number;
}

// Statuses a worker can make progress on. Running jobs are added when chunk
// processing is implemented.
const CLAIMABLE_STATUSES: BulkJobStatus[] = ['queued', 'snapshotting'];

// The job table is the queue: no Redis or broker, so job state and progress
// commit in the same transactions as the moves themselves.
@Injectable()
export class BulkJobQueue {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(BULK_MOVE_CONFIG) private readonly config: BulkMoveConfig,
  ) {}

  // Takes the next due job and leases it to this worker.
  //
  // - FOR UPDATE SKIP LOCKED lets workers claim concurrently without waiting
  //   on each other; the claimable_jobs index serves the ORDER BY.
  // - lease_epoch + 1 is this worker's fencing token.
  // - A queued job is only taken if its workspace has no active job; the
  //   one_running_job_per_workspace index rejects the loser if two workers
  //   race, which counts as "nothing claimed".
  //
  // onlyWorkspacesPid restricts the claim to one workspace; tests use it so
  // they never pick up another test's jobs.
  async claim(onlyWorkspacesPid?: string): Promise<ClaimedJob | null> {
    try {
      const [row] = await queryRows<JobRow>(
        this.dataSource,
        `UPDATE bulk_jobs j
         SET lease_epoch = j.lease_epoch + 1,
             lease_expires_at = now() + make_interval(secs => $1),
             status = CASE WHEN j.status = 'queued' THEN 'snapshotting' ELSE j.status END,
             updated_at = now()
         WHERE j.bulk_jobs_pid = (
           SELECT c.bulk_jobs_pid FROM bulk_jobs c
           WHERE c.status = ANY($2)
             AND c.next_run_at <= now()
             AND (c.lease_expires_at IS NULL OR c.lease_expires_at < now())
             AND ($3::uuid IS NULL OR c.workspaces_pid = $3::uuid)
             AND (c.status <> 'queued' OR NOT EXISTS (
               SELECT 1 FROM bulk_jobs active
               WHERE active.workspaces_pid = c.workspaces_pid
                 AND active.status IN ('snapshotting', 'running')))
           ORDER BY c.next_run_at
           LIMIT 1
           FOR UPDATE SKIP LOCKED)
         RETURNING j.bulk_jobs_pid, j.workspaces_pid, j.status, j.filter,
                   j.target_stages_pid, j.total, j.cursor_seq, j.lease_epoch,
                   j.failed_attempts`,
        [
          this.config.leaseSeconds,
          CLAIMABLE_STATUSES,
          onlyWorkspacesPid ?? null,
        ],
      );
      return row ? toClaimedJob(row) : null;
    } catch (error) {
      if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
        return null;
      }
      throw error;
    }
  }

  // Marks the job failed for good, e.g. when its filter matches too many
  // deals. Returns false if the lease was lost.
  async fail(job: ClaimedJob, message: string): Promise<boolean> {
    const rows = await queryRows(
      this.dataSource,
      `UPDATE bulk_jobs
       SET status = 'failed', last_error = $3, finished_at = now(),
           lease_expires_at = NULL, updated_at = now()
       WHERE bulk_jobs_pid = $1 AND lease_epoch = $2
       RETURNING 1`,
      [job.bulkJobsPid, job.leaseEpoch, message],
    );
    return rows.length > 0;
  }

  // Records an unexpected failure and schedules a retry with exponential
  // backoff (1s, 2s, 4s, … capped at 60s). After maxAttempts failures in a
  // row the job is marked failed. Returns false if the lease was lost.
  async recordFailure(job: ClaimedJob, message: string): Promise<boolean> {
    const rows = await queryRows(
      this.dataSource,
      `UPDATE bulk_jobs
       SET failed_attempts = failed_attempts + 1,
           last_error = $3,
           status = CASE WHEN failed_attempts + 1 >= $4 THEN 'failed' ELSE status END,
           finished_at = CASE WHEN failed_attempts + 1 >= $4 THEN now() ELSE finished_at END,
           next_run_at = now() + make_interval(secs => least(60, power(2, failed_attempts))),
           lease_expires_at = NULL,
           updated_at = now()
       WHERE bulk_jobs_pid = $1 AND lease_epoch = $2
       RETURNING 1`,
      [job.bulkJobsPid, job.leaseEpoch, message, this.config.maxAttempts],
    );
    return rows.length > 0;
  }
}

function toClaimedJob(row: JobRow): ClaimedJob {
  return {
    bulkJobsPid: row.bulk_jobs_pid,
    workspacesPid: row.workspaces_pid,
    status: row.status,
    filter: row.filter,
    targetStagesPid: row.target_stages_pid,
    total: row.total,
    cursorSeq: row.cursor_seq,
    leaseEpoch: row.lease_epoch,
    failedAttempts: row.failed_attempts,
  };
}
