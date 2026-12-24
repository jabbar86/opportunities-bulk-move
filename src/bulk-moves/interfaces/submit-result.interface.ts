import type { BulkJob } from '../../database/entities/bulk-job.entity.js';

export interface SubmitResult {
  job: BulkJob;
  // false when an earlier request with the same Idempotency-Key created it.
  created: boolean;
}
