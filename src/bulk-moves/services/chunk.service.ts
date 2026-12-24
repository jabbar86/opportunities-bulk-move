import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../../config/bulk-move.config.js';
import { queryRows } from '../../database/postgres.js';
import type { ClaimedJob } from '../interfaces/claimed-job.interface.js';

export type ChunkOutcome =
  | {
      kind: 'processed';
      moved: number;
      skipped: number;
      cursorSeq: number;
      completed: boolean;
    }
  // Another worker took the job over; nothing was written.
  | { kind: 'lost_lease' };

interface ChunkCounts {
  moved: number;
  skipped: number;
}

// Moves one chunk of a job's snapshot, compare-and-set per deal.
//
// Each deal moves only if its stage_version still equals the version seen
// when the snapshot was taken (expected_stage_version). A deal someone moved
// by hand since then is left alone and recorded as skipped_conflict: the
// manual move is newer and deliberate, so the job never overwrites it. No row
// locks are held beyond this short transaction; a manual move that holds a
// deal's lock makes this UPDATE wait, then re-check the version and skip.
//
// The 'moved' and every 'skipped_*' reason map to a single statement:
//   chunk    the next seq range of bulk_job_items
//   moved    the CAS UPDATE; RETURNING old.stages_pid gives the from-stage
//   logged   one stage_transitions_logs row per moved deal, tagged with the job
//   current  each deal's stage as it was before this statement, to explain skips
//   outcomes the outcome recorded on each item
const MOVE_CHUNK = `
  WITH chunk AS (
    SELECT seq, opportunities_pid, expected_stage_version
    FROM bulk_job_items
    WHERE bulk_jobs_pid = $1 AND seq > $2 AND seq <= $3
  ),
  moved AS (
    UPDATE opportunities o
    SET stages_pid = $5, stage_version = o.stage_version + 1, updated_at = now()
    FROM chunk c
    WHERE o.workspaces_pid = $4
      AND o.opportunities_pid = c.opportunities_pid
      AND o.stage_version = c.expected_stage_version
      AND o.stages_pid <> $5
    RETURNING o.opportunities_pid, old.stages_pid AS from_stages_pid,
              new.stage_version
  ),
  logged AS (
    INSERT INTO stage_transitions_logs
      (workspaces_pid, opportunities_pid, from_stages_pid, to_stages_pid,
       stage_version, bulk_jobs_pid)
    SELECT $4, opportunities_pid, from_stages_pid, $5, stage_version, $1
    FROM moved
  ),
  current AS (
    SELECT c.seq, o.stages_pid
    FROM chunk c
    LEFT JOIN opportunities o
      ON o.workspaces_pid = $4 AND o.opportunities_pid = c.opportunities_pid
  ),
  outcomes AS (
    UPDATE bulk_job_items i
    SET outcome = CASE
          WHEN m.opportunities_pid IS NOT NULL THEN 'moved'
          WHEN cur.stages_pid IS NULL THEN 'skipped_not_found'
          WHEN cur.stages_pid = $5 THEN 'skipped_already_in_target'
          ELSE 'skipped_conflict'
        END,
        updated_at = now()
    FROM chunk c
    JOIN current cur ON cur.seq = c.seq
    LEFT JOIN moved m ON m.opportunities_pid = c.opportunities_pid
    WHERE i.bulk_jobs_pid = $1 AND i.seq = c.seq
    RETURNING i.outcome
  )
  SELECT count(*) FILTER (WHERE outcome = 'moved')::int AS moved,
         count(*) FILTER (WHERE outcome <> 'moved')::int AS skipped
  FROM outcomes`;

// The target stage was deleted mid-job: nothing more can be moved, so the
// rest of the snapshot is skipped chunk by chunk with that reason.
const SKIP_CHUNK = `
  WITH outcomes AS (
    UPDATE bulk_job_items
    SET outcome = 'skipped_target_deleted', updated_at = now()
    WHERE bulk_jobs_pid = $1 AND seq > $2 AND seq <= $3
    RETURNING 1
  )
  SELECT 0 AS moved, count(*)::int AS skipped FROM outcomes`;

@Injectable()
export class ChunkService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(BULK_MOVE_CONFIG) private readonly config: BulkMoveConfig,
  ) {}

  // Everything for one chunk commits together: the deals, their transition
  // logs, the item outcomes and the job's cursor. After a crash the cursor
  // therefore always matches what was moved, and the next attempt resumes at
  // seq > cursor_seq without gaps or repeats.
  async process(job: ClaimedJob): Promise<ChunkOutcome> {
    return this.dataSource.transaction(async (manager) => {
      // Fences out a stale worker and holds the job until this commits.
      const [owned] = await queryRows<{ cursor_seq: number; total: number }>(
        manager,
        `SELECT cursor_seq, total FROM bulk_jobs
         WHERE bulk_jobs_pid = $1 AND lease_epoch = $2 AND status = 'running'
         FOR UPDATE`,
        [job.bulkJobsPid, job.leaseEpoch],
      );
      if (!owned) {
        return { kind: 'lost_lease' };
      }

      const from = owned.cursor_seq;
      const to = Math.min(from + this.config.chunkSize, owned.total);
      const counts = (await this.targetExists(manager, job))
        ? await this.moveChunk(manager, job, from, to)
        : await this.skipChunk(manager, job, from, to);

      const cursorSeq = from + counts.moved + counts.skipped;
      const completed = cursorSeq >= owned.total;
      await queryRows(
        manager,
        `UPDATE bulk_jobs
         SET cursor_seq = $2,
             moved_count = moved_count + $3,
             skipped_count = skipped_count + $4,
             status = CASE WHEN $5 THEN 'completed' ELSE 'running' END,
             finished_at = CASE WHEN $5 THEN now() END,
             failed_attempts = 0,
             last_progress_at = now(),
             -- Pacing: the job isn't due again until the pause has passed, so
             -- it holds no connection meanwhile. clock_timestamp(), because
             -- now() is when this transaction began: a slow chunk would use
             -- up its own pause just when the database needs it.
             next_run_at = clock_timestamp() + make_interval(secs => $6::float8 / 1000),
             lease_expires_at = NULL,
             updated_at = now()
         WHERE bulk_jobs_pid = $1`,
        [
          job.bulkJobsPid,
          cursorSeq,
          counts.moved,
          counts.skipped,
          completed,
          this.config.chunkPauseMs,
        ],
      );
      return { kind: 'processed', ...counts, cursorSeq, completed };
    });
  }

  private async targetExists(
    manager: EntityManager,
    job: ClaimedJob,
  ): Promise<boolean> {
    const [row] = await queryRows(
      manager,
      `SELECT 1 FROM stages
       WHERE workspaces_pid = $1 AND stages_pid = $2 AND NOT is_deleted`,
      [job.workspacesPid, job.targetStagesPid],
    );
    return row !== undefined;
  }

  private async moveChunk(
    manager: EntityManager,
    job: ClaimedJob,
    from: number,
    to: number,
  ): Promise<ChunkCounts> {
    const [counts] = await queryRows<ChunkCounts>(manager, MOVE_CHUNK, [
      job.bulkJobsPid,
      from,
      to,
      job.workspacesPid,
      job.targetStagesPid,
    ]);
    return counts;
  }

  private async skipChunk(
    manager: EntityManager,
    job: ClaimedJob,
    from: number,
    to: number,
  ): Promise<ChunkCounts> {
    const [counts] = await queryRows<ChunkCounts>(manager, SKIP_CHUNK, [
      job.bulkJobsPid,
      from,
      to,
    ]);
    return counts;
  }
}
