import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'stage_transitions_logs' })
export class StageTransitionsLog {
  // pg returns bigint as a string.
  @Column({ type: 'bigint', generatedIdentity: 'ALWAYS' })
  @Generated('increment')
  id: string;

  @PrimaryColumn({
    name: 'stage_transitions_logs_pid',
    type: 'uuid',
    default: () => 'uuidv7()',
  })
  stageTransitionsLogsPid: string;

  @Column({ name: 'workspaces_pid', type: 'uuid' })
  workspacesPid: string;

  @Column({ name: 'opportunities_pid', type: 'uuid' })
  opportunitiesPid: string;

  @Column({ name: 'from_stages_pid', type: 'uuid' })
  fromStagesPid: string;

  @Column({ name: 'to_stages_pid', type: 'uuid' })
  toStagesPid: string;

  @Column({ name: 'stage_version', type: 'integer' })
  stageVersion: number;

  // NULL = manual move.
  @Column({ name: 'bulk_jobs_pid', type: 'uuid', nullable: true })
  bulkJobsPid: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
