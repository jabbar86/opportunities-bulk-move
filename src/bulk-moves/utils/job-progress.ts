import type { BulkJob } from '../../database/entities/bulk-job.entity.js';

export const JOB_STATES = [
  'queued',
  'waiting',
  'running',
  'slow',
  'retrying',
  'stuck',
  'completed',
  'failed',
] as const;
export type JobState = (typeof JOB_STATES)[number];

export interface ProgressThresholds {
  slowAfterSeconds: number;
  stuckAfterSeconds: number;
}

export interface JobProgress {
  state: JobState;
  stateReason: string;
  // 0-100, one decimal; null until the snapshot exists.
  percent: number | null;
  // Deals processed per second since the job started.
  ratePerSecond: number | null;
  etaSeconds: number | null;
}

// Derives what a user needs to know about a job from its committed columns
// alone, so the answer is the same whichever process asks and survives any
// restart. The states separate the three cases the brief names:
// - slow:  still committing chunks, just not recently;
// - stuck: due, nothing scheduled, and no commit for stuckAfterSeconds —
//          longer than the lease, so a dead worker's lease has expired and
//          no worker has taken over;
// - failed / retrying: an error, final or with a retry scheduled.
export function jobProgress(
  job: BulkJob,
  now: Date,
  thresholds: ProgressThresholds,
  // A queued job whose workspace already has an active job.
  blockedByActiveJob: boolean,
): JobProgress {
  const percent =
    job.total === null
      ? null
      : job.total === 0
        ? 100
        : Math.round((job.cursorSeq / job.total) * 1000) / 10;
  const ratePerSecond = rate(job);
  const progress = { percent, ratePerSecond, etaSeconds: null };

  if (job.status === 'completed') {
    return {
      ...progress,
      state: 'completed',
      stateReason: `Moved ${job.movedCount}, skipped ${job.skippedCount}`,
    };
  }
  if (job.status === 'failed') {
    return {
      ...progress,
      state: 'failed',
      stateReason: job.lastError ?? 'Failed',
    };
  }

  if (job.status === 'queued') {
    if (blockedByActiveJob) {
      return {
        ...progress,
        state: 'waiting',
        stateReason:
          'Waiting for another bulk move in this workspace to finish',
      };
    }
    const queuedFor = seconds(now, job.createdAt);
    return queuedFor > thresholds.stuckAfterSeconds
      ? {
          ...progress,
          state: 'stuck',
          stateReason: `Queued for ${queuedFor}s with no worker picking it up`,
        }
      : { ...progress, state: 'queued', stateReason: 'Waiting for a worker' };
  }

  // snapshotting or running
  if (job.failedAttempts > 0 && job.nextRunAt > now) {
    return {
      ...progress,
      state: 'retrying',
      stateReason: `Attempt ${job.failedAttempts} failed (${job.lastError ?? 'unknown error'}); retrying in ${seconds(job.nextRunAt, now)}s`,
    };
  }
  const idle = seconds(
    now,
    job.lastProgressAt ?? job.startedAt ?? job.createdAt,
  );
  if (idle > thresholds.stuckAfterSeconds) {
    return {
      ...progress,
      state: 'stuck',
      stateReason: `No progress for ${idle}s; no worker appears to be processing it`,
    };
  }
  const etaSeconds =
    ratePerSecond && job.total !== null
      ? Math.ceil((job.total - job.cursorSeq) / ratePerSecond)
      : null;
  if (idle > thresholds.slowAfterSeconds) {
    return {
      ...progress,
      etaSeconds,
      state: 'slow',
      stateReason: `Still running, but the last progress was ${idle}s ago`,
    };
  }
  return {
    ...progress,
    etaSeconds,
    state: 'running',
    stateReason:
      job.status === 'snapshotting'
        ? 'Finding the matching opportunities'
        : `Moved ${job.cursorSeq} of ${job.total ?? 0}`,
  };
}

function rate(job: BulkJob): number | null {
  const end = job.finishedAt ?? job.lastProgressAt;
  if (!job.startedAt || !end || job.cursorSeq === 0) {
    return null;
  }
  const elapsed = (end.getTime() - job.startedAt.getTime()) / 1000;
  return elapsed > 0 ? Math.round(job.cursorSeq / elapsed) : null;
}

function seconds(later: Date, earlier: Date): number {
  return Math.max(0, Math.round((later.getTime() - earlier.getTime()) / 1000));
}
