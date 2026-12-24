import { readIntEnv } from './read-int-env.js';

// The brief's limit on how many opportunities one bulk move may touch.
export const MAX_BULK_MOVE_ITEMS = 50_000;

export interface BulkMoveConfig {
  // Opportunities moved per chunk transaction.
  chunkSize: number;
  // Pause between chunks, leaving room for interactive requests.
  chunkPauseMs: number;
  // Most opportunities a job may match; at most MAX_BULK_MOVE_ITEMS.
  maxItems: number;
  // How long a claimed job belongs to one worker before another may take it.
  leaseSeconds: number;
  // Unexpected failures in a row before the job is marked failed.
  maxAttempts: number;
  // How often an idle worker looks for work.
  pollIntervalMs: number;
  // Progress older than this reports the job as slow.
  slowAfterSeconds: number;
  // No progress for this long (and no retry pending) reports it as stuck.
  stuckAfterSeconds: number;
}

// Read from the BULK_* and WORKER_* variables. Throws on invalid values so a
// typo fails at startup instead of mis-pacing a running job.
export function bulkMoveConfig(): BulkMoveConfig {
  return {
    chunkSize: readIntEnv('BULK_CHUNK_SIZE', 500, 1, 10_000),
    chunkPauseMs: readIntEnv('BULK_CHUNK_PAUSE_MS', 200, 0, 60_000),
    maxItems: readIntEnv(
      'BULK_MAX_ITEMS',
      MAX_BULK_MOVE_ITEMS,
      1,
      MAX_BULK_MOVE_ITEMS,
    ),
    leaseSeconds: readIntEnv('BULK_LEASE_SECONDS', 30, 5, 600),
    maxAttempts: readIntEnv('BULK_MAX_ATTEMPTS', 5, 1, 20),
    pollIntervalMs: readIntEnv('WORKER_POLL_INTERVAL_MS', 1_000, 50, 60_000),
    slowAfterSeconds: readIntEnv('BULK_SLOW_AFTER_SECONDS', 10, 1, 3_600),
    stuckAfterSeconds: readIntEnv('BULK_STUCK_AFTER_SECONDS', 60, 1, 86_400),
  };
}

// Injection token, so tests can provide their own values.
export const BULK_MOVE_CONFIG = Symbol('BULK_MOVE_CONFIG');
