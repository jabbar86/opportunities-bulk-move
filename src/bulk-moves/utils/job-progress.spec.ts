import type { BulkJob } from '../../database/entities/bulk-job.entity.js';
import { jobProgress } from './job-progress.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const THRESHOLDS = { slowAfterSeconds: 10, stuckAfterSeconds: 60 };

function ago(seconds: number): Date {
  return new Date(NOW.getTime() - seconds * 1000);
}

function job(overrides: Partial<BulkJob>): BulkJob {
  return {
    status: 'running',
    total: 1000,
    cursorSeq: 400,
    movedCount: 390,
    skippedCount: 10,
    failedAttempts: 0,
    lastError: null,
    createdAt: ago(30),
    startedAt: ago(20),
    lastProgressAt: ago(1),
    nextRunAt: ago(0),
    finishedAt: null,
    ...overrides,
  } as BulkJob;
}

describe('jobProgress', () => {
  it('reports a job committing chunks as running, with rate and ETA', () => {
    // 400 processed in the 19 s between start and the last commit.
    expect(jobProgress(job({}), NOW, THRESHOLDS, false)).toEqual({
      state: 'running',
      stateReason: 'Moved 400 of 1000',
      percent: 40,
      ratePerSecond: 21,
      etaSeconds: 29,
    });
  });

  it('reports slow when the last commit is older than the slow threshold', () => {
    const progress = jobProgress(
      job({ lastProgressAt: ago(25) }),
      NOW,
      THRESHOLDS,
      false,
    );

    expect(progress.state).toBe('slow');
    expect(progress.stateReason).toContain('25s ago');
  });

  it('reports stuck when nothing has been committed past the stuck threshold', () => {
    const progress = jobProgress(
      job({ lastProgressAt: ago(90) }),
      NOW,
      THRESHOLDS,
      false,
    );

    expect(progress.state).toBe('stuck');
    expect(progress.etaSeconds).toBeNull();
  });

  it('reports retrying, not stuck, while a retry is scheduled after an error', () => {
    const progress = jobProgress(
      job({
        lastProgressAt: ago(90),
        failedAttempts: 2,
        lastError: 'connection reset',
        nextRunAt: new Date(NOW.getTime() + 4000),
      }),
      NOW,
      THRESHOLDS,
      false,
    );

    expect(progress).toMatchObject({
      state: 'retrying',
      stateReason: 'Attempt 2 failed (connection reset); retrying in 4s',
    });
  });

  it('does not treat the normal pause between chunks as a retry', () => {
    const progress = jobProgress(
      job({ nextRunAt: new Date(NOW.getTime() + 200) }),
      NOW,
      THRESHOLDS,
      false,
    );

    expect(progress.state).toBe('running');
  });

  it('tells waiting behind another job apart from queued and from stuck', () => {
    const queuedFields: Partial<BulkJob> = {
      status: 'queued',
      total: null,
      cursorSeq: 0,
      startedAt: null,
      lastProgressAt: null,
    };
    const queued = job(queuedFields);

    expect(jobProgress(queued, NOW, THRESHOLDS, true).state).toBe('waiting');
    expect(jobProgress(queued, NOW, THRESHOLDS, false)).toMatchObject({
      state: 'queued',
      percent: null,
      ratePerSecond: null,
    });
    expect(
      jobProgress(
        job({ ...queuedFields, createdAt: ago(120) }),
        NOW,
        THRESHOLDS,
        false,
      ),
    ).toMatchObject({
      state: 'stuck',
      stateReason: 'Queued for 120s with no worker picking it up',
    });
  });

  it('reports final states with their outcome', () => {
    expect(
      jobProgress(
        job({ status: 'completed', cursorSeq: 1000, finishedAt: ago(0) }),
        NOW,
        THRESHOLDS,
        false,
      ),
    ).toMatchObject({
      state: 'completed',
      stateReason: 'Moved 390, skipped 10',
      percent: 100,
    });
    expect(
      jobProgress(
        job({ status: 'failed', lastError: 'Filter matches too many' }),
        NOW,
        THRESHOLDS,
        false,
      ),
    ).toMatchObject({
      state: 'failed',
      stateReason: 'Filter matches too many',
    });
  });

  it('reports 100% for a job with nothing to move', () => {
    expect(
      jobProgress(
        job({
          status: 'completed',
          total: 0,
          cursorSeq: 0,
          finishedAt: ago(0),
        }),
        NOW,
        THRESHOLDS,
        false,
      ).percent,
    ).toBe(100);
  });
});
