import { bulkMoveConfig } from './bulk-move.config.js';

const VARIABLES = [
  'BULK_CHUNK_SIZE',
  'BULK_CHUNK_PAUSE_MS',
  'BULK_MAX_ITEMS',
  'BULK_LEASE_SECONDS',
  'BULK_MAX_ATTEMPTS',
  'WORKER_POLL_INTERVAL_MS',
  'BULK_SLOW_AFTER_SECONDS',
  'BULK_STUCK_AFTER_SECONDS',
];

describe('bulkMoveConfig', () => {
  beforeEach(() => {
    for (const name of VARIABLES) {
      vi.stubEnv(name, '');
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses defaults when the variables are unset', () => {
    expect(bulkMoveConfig()).toEqual({
      chunkSize: 500,
      chunkPauseMs: 200,
      maxItems: 50_000,
      leaseSeconds: 30,
      maxAttempts: 5,
      pollIntervalMs: 1_000,
      slowAfterSeconds: 10,
      stuckAfterSeconds: 60,
    });
  });

  it('reads the variables', () => {
    vi.stubEnv('BULK_CHUNK_SIZE', '1000');
    vi.stubEnv('BULK_CHUNK_PAUSE_MS', '0');
    vi.stubEnv('BULK_MAX_ITEMS', '10');

    expect(bulkMoveConfig()).toMatchObject({
      chunkSize: 1000,
      chunkPauseMs: 0,
      maxItems: 10,
    });
  });

  it.each([
    ['BULK_CHUNK_SIZE', '0'],
    ['BULK_CHUNK_SIZE', '12.5'],
    ['BULK_CHUNK_SIZE', 'many'],
    ['BULK_CHUNK_PAUSE_MS', '-1'],
    ['BULK_MAX_ITEMS', '50001'],
    ['BULK_LEASE_SECONDS', '1'],
  ])('rejects %s=%s', (name, value) => {
    vi.stubEnv(name, value);

    expect(() => bulkMoveConfig()).toThrow(name);
  });
});
