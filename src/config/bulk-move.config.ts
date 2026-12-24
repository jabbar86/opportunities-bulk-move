import { readIntEnv } from './read-int-env.js';

export interface BulkMoveConfig {
  // Opportunities moved per chunk transaction.
  chunkSize: number;
  // Pause between chunks, leaving room for interactive requests.
  chunkPauseMs: number;
}

// Read from BULK_CHUNK_SIZE and BULK_CHUNK_PAUSE_MS. Throws on invalid values
// so a typo fails at startup instead of mis-pacing a running job.
export function bulkMoveConfig(): BulkMoveConfig {
  return {
    chunkSize: readIntEnv('BULK_CHUNK_SIZE', 500, 1, 10_000),
    chunkPauseMs: readIntEnv('BULK_CHUNK_PAUSE_MS', 200, 0, 60_000),
  };
}
