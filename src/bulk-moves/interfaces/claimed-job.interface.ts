import type { BulkJobStatus } from '../../database/entities/bulk-job.entity.js';
import type { BulkMoveFilter } from './bulk-move-filter.interface.js';

// A job as seen by the worker that holds its lease. Every write the worker
// makes is conditioned on leaseEpoch still matching, so a worker whose lease
// expired and was taken over can no longer change the job.
export interface ClaimedJob {
  bulkJobsPid: string;
  workspacesPid: string;
  status: BulkJobStatus;
  filter: BulkMoveFilter;
  targetStagesPid: string;
  total: number | null;
  cursorSeq: number;
  leaseEpoch: number;
  failedAttempts: number;
}
