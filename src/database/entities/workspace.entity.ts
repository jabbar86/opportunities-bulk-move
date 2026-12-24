import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'workspaces' })
export class Workspace {
  @Column({ type: 'integer', generatedIdentity: 'ALWAYS' })
  @Generated('increment')
  id: number;

  @PrimaryColumn({
    name: 'workspaces_pid',
    type: 'uuid',
    default: () => 'uuidv7()',
  })
  workspacesPid: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ name: 'bulk_chunk_size', type: 'integer', default: 500 })
  bulkChunkSize: number;

  @Column({ name: 'bulk_chunk_pause_ms', type: 'integer', default: 200 })
  bulkChunkPauseMs: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({ name: 'is_deleted', type: 'boolean', default: false })
  isDeleted: boolean;
}
