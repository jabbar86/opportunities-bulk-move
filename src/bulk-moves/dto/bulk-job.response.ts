import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BULK_JOB_STATUSES,
  type BulkJob,
  type BulkJobStatus,
} from '../../database/entities/bulk-job.entity.js';
import type { BulkMoveFilter } from '../interfaces/bulk-move-filter.interface.js';
import {
  JOB_STATES,
  type JobProgress,
  type JobState,
} from '../utils/job-progress.js';
import { BulkMoveFilterDto } from './bulk-move-filter.dto.js';

// Progress is read from committed columns of bulk_jobs, so it stays accurate
// across worker restarts.
export class BulkJobResponse {
  @ApiProperty({ description: 'Job handle; poll GET /bulk-moves/{pid}' })
  bulkJobsPid: string;

  @ApiProperty({
    enum: BULK_JOB_STATUSES,
    description: 'Stored lifecycle status',
  })
  status: BulkJobStatus;

  @ApiProperty({
    enum: JOB_STATES,
    description:
      'What is happening now: queued, waiting (behind another job in this workspace), running, slow, retrying, stuck, completed or failed',
  })
  state: JobState;

  @ApiProperty({ example: 'Moved 12000 of 49900' })
  stateReason: string;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 24 })
  percent: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Deals processed per second since the job started',
  })
  ratePerSecond: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  etaSeconds: number | null;

  @ApiProperty({ type: BulkMoveFilterDto })
  filter: BulkMoveFilter;

  @ApiProperty()
  targetStagesPid: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Deals in the snapshot; null until the worker has built it',
  })
  total: number | null;

  @ApiProperty({ description: 'Deals processed so far (moved + skipped)' })
  processed: number;

  @ApiProperty()
  moved: number;

  @ApiProperty({
    description: 'Changed by someone else after the snapshot, and similar',
  })
  skipped: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  lastError: string | null;

  @ApiProperty({ description: 'Failed attempts in a row; reset on success' })
  failedAttempts: number;

  @ApiPropertyOptional({
    type: Date,
    nullable: true,
    description: 'When the job next runs, while a retry is scheduled',
  })
  nextAttemptAt: Date | null;

  @ApiPropertyOptional({
    type: Date,
    nullable: true,
    description: 'When a worker first picked the job up',
  })
  startedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastProgressAt: Date | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  finishedAt: Date | null;

  static from(job: BulkJob, progress: JobProgress): BulkJobResponse {
    return {
      bulkJobsPid: job.bulkJobsPid,
      status: job.status,
      ...progress,
      filter: job.filter as BulkMoveFilter,
      targetStagesPid: job.targetStagesPid,
      total: job.total,
      processed: job.cursorSeq,
      moved: job.movedCount,
      skipped: job.skippedCount,
      lastError: job.lastError,
      failedAttempts: job.failedAttempts,
      nextAttemptAt: progress.state === 'retrying' ? job.nextRunAt : null,
      startedAt: job.startedAt,
      createdAt: job.createdAt,
      lastProgressAt: job.lastProgressAt,
      finishedAt: job.finishedAt,
    };
  }
}
