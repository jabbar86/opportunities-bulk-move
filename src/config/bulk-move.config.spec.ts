import { bulkMoveConfig } from './bulk-move.config.js';

describe('bulkMoveConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses defaults when the variables are unset', () => {
    vi.stubEnv('BULK_CHUNK_SIZE', '');
    vi.stubEnv('BULK_CHUNK_PAUSE_MS', '');

    expect(bulkMoveConfig()).toEqual({ chunkSize: 500, chunkPauseMs: 200 });
  });

  it('reads the variables', () => {
    vi.stubEnv('BULK_CHUNK_SIZE', '1000');
    vi.stubEnv('BULK_CHUNK_PAUSE_MS', '0');

    expect(bulkMoveConfig()).toEqual({ chunkSize: 1000, chunkPauseMs: 0 });
  });

  it.each([
    ['BULK_CHUNK_SIZE', '0'],
    ['BULK_CHUNK_SIZE', '12.5'],
    ['BULK_CHUNK_SIZE', 'many'],
    ['BULK_CHUNK_PAUSE_MS', '-1'],
  ])('rejects %s=%s', (name, value) => {
    vi.stubEnv(name, value);

    expect(() => bulkMoveConfig()).toThrow(name);
  });
});
