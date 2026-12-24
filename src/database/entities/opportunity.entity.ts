import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export const OPPORTUNITY_STATUSES = [
  'open',
  'won',
  'lost',
  'abandoned',
] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

@Entity({ name: 'opportunities' })
export class Opportunity {
  @Column({ type: 'integer', generatedIdentity: 'ALWAYS' })
  @Generated('increment')
  id: number;

  @PrimaryColumn({
    name: 'opportunities_pid',
    type: 'uuid',
    default: () => 'uuidv7()',
  })
  opportunitiesPid: string;

  @Column({ name: 'workspaces_pid', type: 'uuid' })
  workspacesPid: string;

  @Column({ name: 'stages_pid', type: 'uuid' })
  stagesPid: string;

  @Column({ name: 'stage_version', type: 'integer', default: 0 })
  stageVersion: number;

  @Column({ type: 'text' })
  name: string;

  // pg returns bigint as a string; kept as a string so no precision is lost.
  @Column({ name: 'amount_minor', type: 'bigint' })
  amountMinor: string;

  @Column({ type: 'char', length: 3 })
  currency: string;

  @Column({ type: 'varchar', length: 32, default: 'open' })
  status: OpportunityStatus;

  @Column({ name: 'owners_pid', type: 'uuid' })
  ownersPid: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
