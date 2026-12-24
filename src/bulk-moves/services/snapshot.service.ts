import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../../config/bulk-move.config.js';
import { queryRows } from '../../database/postgres.js';
import type { ClaimedJob } from '../interfaces/claimed-job.interface.js';
import { filterSql } from '../utils/filter-sql.js';
import { PermanentJobError } from '../utils/permanent-job-error.js';

export type SnapshotOutcome =
  // Snapshot stored; the job is running, or completed if nothing matched.
  | { kind: 'built'; total: number }
  // Another worker took the job over; nothing was written.
  | { kind: 'lost_lease' };

// Freezes the set of deals a job will move into bulk_job_items.
@Injectable()
export class SnapshotService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(BULK_MOVE_CONFIG) private readonly config: BulkMoveConfig,
  ) {}

  // All in one transaction: a crash or error leaves no items and no change
  // to the job, so the next attempt simply starts over.
  async build(job: ClaimedJob): Promise<SnapshotOutcome> {
    return this.dataSource.transaction(async (manager) => {
      // Locking the job row both fences out a stale worker (the epoch must
      // still be ours) and keeps the job from being claimed again until this
      // transaction ends, even if the lease runs out meanwhile.
      const [owned] = await queryRows(
        manager,
        `SELECT 1 FROM bulk_jobs
         WHERE bulk_jobs_pid = $1 AND lease_epoch = $2 AND status = 'snapshotting'
         FOR UPDATE`,
        [job.bulkJobsPid, job.leaseEpoch],
      );
      if (!owned) {
        return { kind: 'lost_lease' };
      }

      const [target] = await queryRows(
        manager,
        `SELECT 1 FROM stages
         WHERE workspaces_pid = $1 AND stages_pid = $2 AND NOT is_deleted`,
        [job.workspacesPid, job.targetStagesPid],
      );
      if (!target) {
        throw new PermanentJobError('Target stage no longer exists');
      }

      // Deals already in the target stage are left out: moving them would
      // change nothing. Items are numbered in pid order so a chunk is a
      // seq range. Taking one more than the limit tells us it was exceeded.
      const filter = filterSql(job.filter, 5);
      const conditions = [
        'workspaces_pid = $2',
        'stages_pid <> $3',
        ...filter.conditions,
      ].join(' AND ');
      const [{ count }] = await queryRows<{ count: number }>(
        manager,
        `WITH matched AS (
           INSERT INTO bulk_job_items
             (bulk_jobs_pid, seq, opportunities_pid, expected_stage_version)
           SELECT $1, row_number() OVER (ORDER BY opportunities_pid),
                  opportunities_pid, stage_version
           FROM opportunities
           WHERE ${conditions}
           ORDER BY opportunities_pid
           LIMIT $4
           RETURNING 1)
         SELECT count(*)::int AS count FROM matched`,
        [
          job.bulkJobsPid,
          job.workspacesPid,
          job.targetStagesPid,
          this.config.maxItems + 1,
          ...filter.parameters,
        ],
      );
      if (count > this.config.maxItems) {
        throw new PermanentJobError(
          `Filter matches more than ${this.config.maxItems} opportunities`,
        );
      }

      // Nothing to move means the job is already done.
      await queryRows(
        manager,
        `UPDATE bulk_jobs
         SET total = $2,
             status = CASE WHEN $2 = 0 THEN 'completed' ELSE 'running' END,
             finished_at = CASE WHEN $2 = 0 THEN now() END,
             failed_attempts = 0,
             last_progress_at = now(),
             next_run_at = now(),
             lease_expires_at = NULL,
             updated_at = now()
         WHERE bulk_jobs_pid = $1`,
        [job.bulkJobsPid, count],
      );
      return { kind: 'built', total: count };
    });
  }
}
