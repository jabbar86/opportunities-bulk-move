import { MigrationInterface, QueryRunner } from 'typeorm';

// Bulk-move pacing moved from per-workspace columns to the BULK_CHUNK_SIZE and
// BULK_CHUNK_PAUSE_MS environment variables, so one setting applies to all
// workspaces.
export class DropWorkspaceBulkPacing1798108107000 implements MigrationInterface {
  name = 'DropWorkspaceBulkPacing1798108107000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE workspaces
        DROP COLUMN bulk_chunk_size,
        DROP COLUMN bulk_chunk_pause_ms
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE workspaces
        ADD COLUMN bulk_chunk_size integer NOT NULL DEFAULT 500
          CONSTRAINT workspaces_bulk_chunk_size_positive CHECK (bulk_chunk_size > 0),
        ADD COLUMN bulk_chunk_pause_ms integer NOT NULL DEFAULT 200
          CONSTRAINT workspaces_bulk_chunk_pause_ms_non_negative CHECK (bulk_chunk_pause_ms >= 0)
    `);
  }
}
