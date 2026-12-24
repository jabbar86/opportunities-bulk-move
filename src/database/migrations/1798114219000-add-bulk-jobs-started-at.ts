import { MigrationInterface, QueryRunner } from 'typeorm';

// When a worker first claimed the job. Progress rate and ETA are measured
// from here, so time spent waiting in the queue doesn't count as slowness.
export class AddBulkJobsStartedAt1798114219000 implements MigrationInterface {
  name = 'AddBulkJobsStartedAt1798114219000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE bulk_jobs ADD COLUMN started_at timestamptz`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE bulk_jobs DROP COLUMN started_at`);
  }
}
