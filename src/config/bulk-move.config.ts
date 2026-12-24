export interface BulkMoveConfig {
  // Opportunities moved per chunk transaction.
  chunkSize: number;
  // Pause between chunks, leaving room for interactive requests.
  chunkPauseMs: number;
}

function readInt(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${name} must be an integer from ${min} to ${max}; got "${raw}"`,
    );
  }
  return value;
}

// Read from BULK_CHUNK_SIZE and BULK_CHUNK_PAUSE_MS. Throws on invalid values
// so a typo fails at startup instead of mis-pacing a running job.
export function bulkMoveConfig(): BulkMoveConfig {
  return {
    chunkSize: readInt('BULK_CHUNK_SIZE', 500, 1, 10_000),
    chunkPauseMs: readInt('BULK_CHUNK_PAUSE_MS', 200, 0, 60_000),
  };
}
