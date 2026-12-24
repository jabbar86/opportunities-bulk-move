import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BULK_JOB_STATUSES,
  type BulkJob,
  type BulkJobStatus,
} from '../../database/entities/bulk-job.entity.js';
import type { BulkMoveFilter } from '../interfaces/bulk-move-filter.interface.js';
import { BulkMoveFilterDto } from './bulk-move-filter.dto.js';

// Progress is read from committed columns of bulk_jobs, so it stays accurate
// across worker restarts.
export class BulkJobResponse {
  @ApiProperty({ description: 'Job handle; poll GET /bulk-moves/{pid}' })
  bulkJobsPid: string;

  @ApiProperty({ enum: BULK_JOB_STATUSES })
  status: BulkJobStatus;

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

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastProgressAt: Date | null;

  @ApiPropertyOptional({ type: Date, nullable: true })
  finishedAt: Date | null;

  static from(job: BulkJob): BulkJobResponse {
    return {
      bulkJobsPid: job.bulkJobsPid,
      status: job.status,
      filter: job.filter as BulkMoveFilter,
      targetStagesPid: job.targetStagesPid,
      total: job.total,
      processed: job.cursorSeq,
      moved: job.movedCount,
      skipped: job.skippedCount,
      lastError: job.lastError,
      createdAt: job.createdAt,
      lastProgressAt: job.lastProgressAt,
      finishedAt: job.finishedAt,
    };
  }
}
