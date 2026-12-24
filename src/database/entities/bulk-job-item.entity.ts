import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const BULK_JOB_ITEM_OUTCOMES = [
  'moved',
  'skipped_conflict',
  'skipped_already_in_target',
  'skipped_target_deleted',
  'skipped_not_found',
] as const;
export type BulkJobItemOutcome = (typeof BULK_JOB_ITEM_OUTCOMES)[number];

@Entity({ name: 'bulk_job_items' })
export class BulkJobItem {
  @PrimaryColumn({ name: 'bulk_jobs_pid', type: 'uuid' })
  bulkJobsPid: string;

  @PrimaryColumn({ type: 'integer' })
  seq: number;

  @Column({ name: 'opportunities_pid', type: 'uuid' })
  opportunitiesPid: string;

  @Column({ name: 'expected_stage_version', type: 'integer' })
  expectedStageVersion: number;

  // NULL = not processed yet.
  @Column({ type: 'varchar', length: 64, nullable: true })
  outcome: BulkJobItemOutcome | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
