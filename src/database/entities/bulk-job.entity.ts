import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const BULK_JOB_STATUSES = [
  'queued',
  'snapshotting',
  'running',
  'completed',
  'failed',
] as const;
export type BulkJobStatus = (typeof BULK_JOB_STATUSES)[number];

@Entity({ name: 'bulk_jobs' })
export class BulkJob {
  @Column({ type: 'integer', generatedIdentity: 'ALWAYS' })
  @Generated('increment')
  id: number;

  @PrimaryColumn({
    name: 'bulk_jobs_pid',
    type: 'uuid',
    default: () => 'uuidv7()',
  })
  bulkJobsPid: string;

  @Column({ name: 'workspaces_pid', type: 'uuid' })
  workspacesPid: string;

  @Column({ name: 'idempotency_key', type: 'text' })
  idempotencyKey: string;

  @Column({ name: 'request_hash', type: 'text' })
  requestHash: string;

  @Column({ type: 'jsonb' })
  filter: Record<string, unknown>;

  @Column({ name: 'target_stages_pid', type: 'uuid' })
  targetStagesPid: string;

  @Column({ type: 'varchar', length: 32, default: 'queued' })
  status: BulkJobStatus;

  // NULL until the worker has built the snapshot in bulk_job_items.
  @Column({ type: 'integer', nullable: true })
  total: number | null;

  @Column({ name: 'cursor_seq', type: 'integer', default: 0 })
  cursorSeq: number;

  @Column({ name: 'moved_count', type: 'integer', default: 0 })
  movedCount: number;

  @Column({ name: 'skipped_count', type: 'integer', default: 0 })
  skippedCount: number;

  @Column({ name: 'lease_epoch', type: 'integer', default: 0 })
  leaseEpoch: number;

  @Column({ name: 'lease_expires_at', type: 'timestamptz', nullable: true })
  leaseExpiresAt: Date | null;

  @Column({ name: 'next_run_at', type: 'timestamptz', default: () => 'now()' })
  nextRunAt: Date;

  @Column({ name: 'failed_attempts', type: 'integer', default: 0 })
  failedAttempts: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  // When a worker first claimed the job; NULL while queued.
  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'last_progress_at', type: 'timestamptz', nullable: true })
  lastProgressAt: Date | null;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
