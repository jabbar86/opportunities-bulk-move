import { MigrationInterface, QueryRunner } from 'typeorm';

// Mirrors the opportunities-bulk-move DBDraft diagram (docs/schema.md).
// Partial indexes and CHECKs live here, which is why the schema is written
// by hand instead of generated from the entities.
export class InitialSchema1798070400000 implements MigrationInterface {
  name = 'InitialSchema1798070400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE workspaces (
        id integer GENERATED ALWAYS AS IDENTITY,
        workspaces_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        name varchar(255) NOT NULL,
        bulk_chunk_size integer NOT NULL DEFAULT 500
          CONSTRAINT workspaces_bulk_chunk_size_positive CHECK (bulk_chunk_size > 0),
        bulk_chunk_pause_ms integer NOT NULL DEFAULT 200
          CONSTRAINT workspaces_bulk_chunk_pause_ms_non_negative CHECK (bulk_chunk_pause_ms >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        is_deleted boolean NOT NULL DEFAULT false
      )
    `);

    await queryRunner.query(`
      CREATE TABLE owners (
        id integer GENERATED ALWAYS AS IDENTITY,
        owners_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        workspaces_pid uuid NOT NULL REFERENCES workspaces (workspaces_pid),
        name varchar(255) NOT NULL,
        email varchar(320) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        is_deleted boolean NOT NULL DEFAULT false,
        CONSTRAINT owners_tenant_key UNIQUE (workspaces_pid, owners_pid),
        CONSTRAINT owners_email_key UNIQUE (workspaces_pid, email)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE stages (
        id integer GENERATED ALWAYS AS IDENTITY,
        stages_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        workspaces_pid uuid NOT NULL REFERENCES workspaces (workspaces_pid),
        name varchar(255) NOT NULL,
        position integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        is_deleted boolean NOT NULL DEFAULT false,
        CONSTRAINT stages_tenant_key UNIQUE (workspaces_pid, stages_pid),
        CONSTRAINT stages_position_key UNIQUE (workspaces_pid, position)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE opportunities (
        id integer GENERATED ALWAYS AS IDENTITY,
        opportunities_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        workspaces_pid uuid NOT NULL,
        stages_pid uuid NOT NULL,
        stage_version integer NOT NULL DEFAULT 0,
        name text NOT NULL,
        amount_minor bigint NOT NULL
          CONSTRAINT opportunities_amount_minor_non_negative CHECK (amount_minor >= 0),
        currency char(3) NOT NULL
          CONSTRAINT opportunities_currency_iso CHECK (currency ~ '^[A-Z]{3}$'),
        status varchar(32) NOT NULL DEFAULT 'open',
        owners_pid uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT opportunities_tenant_key UNIQUE (workspaces_pid, opportunities_pid),
        CONSTRAINT opportunities_stage_fk FOREIGN KEY (workspaces_pid, stages_pid)
          REFERENCES stages (workspaces_pid, stages_pid),
        CONSTRAINT opportunities_owner_fk FOREIGN KEY (workspaces_pid, owners_pid)
          REFERENCES owners (workspaces_pid, owners_pid)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX opp_stage_list
        ON opportunities (workspaces_pid, stages_pid, created_at, opportunities_pid)
    `);
    await queryRunner.query(`
      CREATE INDEX opp_owner_filter
        ON opportunities (workspaces_pid, owners_pid, stages_pid, created_at)
    `);

    await queryRunner.query(`
      CREATE TABLE bulk_jobs (
        id integer GENERATED ALWAYS AS IDENTITY,
        bulk_jobs_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        workspaces_pid uuid NOT NULL REFERENCES workspaces (workspaces_pid),
        idempotency_key text NOT NULL,
        request_hash text NOT NULL,
        filter jsonb NOT NULL,
        target_stages_pid uuid NOT NULL,
        status varchar(32) NOT NULL DEFAULT 'queued',
        total integer,
        cursor_seq integer NOT NULL DEFAULT 0,
        moved_count integer NOT NULL DEFAULT 0,
        skipped_count integer NOT NULL DEFAULT 0,
        lease_epoch integer NOT NULL DEFAULT 0,
        lease_expires_at timestamptz,
        next_run_at timestamptz NOT NULL DEFAULT now(),
        failed_attempts integer NOT NULL DEFAULT 0,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        last_progress_at timestamptz,
        finished_at timestamptz,
        CONSTRAINT bulk_jobs_idempotency UNIQUE (workspaces_pid, idempotency_key),
        CONSTRAINT bulk_jobs_target_stage_fk FOREIGN KEY (workspaces_pid, target_stages_pid)
          REFERENCES stages (workspaces_pid, stages_pid),
        CONSTRAINT progress_adds_up CHECK (moved_count + skipped_count = cursor_seq),
        CONSTRAINT cursor_within_total CHECK (cursor_seq <= total)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX one_running_job_per_workspace
        ON bulk_jobs (workspaces_pid)
        WHERE status IN ('snapshotting', 'running')
    `);
    await queryRunner.query(`
      CREATE INDEX claimable_jobs
        ON bulk_jobs (next_run_at)
        WHERE status IN ('queued', 'snapshotting', 'running')
    `);

    await queryRunner.query(`
      CREATE TABLE bulk_job_items (
        bulk_jobs_pid uuid NOT NULL REFERENCES bulk_jobs (bulk_jobs_pid) ON DELETE CASCADE,
        seq integer NOT NULL,
        opportunities_pid uuid NOT NULL,
        expected_stage_version integer NOT NULL,
        outcome varchar(64),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (bulk_jobs_pid, seq)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE stage_transitions_logs (
        id bigint GENERATED ALWAYS AS IDENTITY,
        stage_transitions_logs_pid uuid PRIMARY KEY DEFAULT uuidv7(),
        workspaces_pid uuid NOT NULL,
        opportunities_pid uuid NOT NULL,
        from_stages_pid uuid NOT NULL,
        to_stages_pid uuid NOT NULL,
        stage_version integer NOT NULL,
        bulk_jobs_pid uuid REFERENCES bulk_jobs (bulk_jobs_pid),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT one_transition_per_version
          UNIQUE (workspaces_pid, opportunities_pid, stage_version),
        CONSTRAINT stage_transitions_logs_opportunity_fk FOREIGN KEY (workspaces_pid, opportunities_pid)
          REFERENCES opportunities (workspaces_pid, opportunities_pid),
        CONSTRAINT stage_transitions_logs_from_stage_fk FOREIGN KEY (workspaces_pid, from_stages_pid)
          REFERENCES stages (workspaces_pid, stages_pid),
        CONSTRAINT stage_transitions_logs_to_stage_fk FOREIGN KEY (workspaces_pid, to_stages_pid)
          REFERENCES stages (workspaces_pid, stages_pid)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX one_transition_per_job_item
        ON stage_transitions_logs (bulk_jobs_pid, opportunities_pid)
        WHERE bulk_jobs_pid IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE stage_transitions_logs`);
    await queryRunner.query(`DROP TABLE bulk_job_items`);
    await queryRunner.query(`DROP TABLE bulk_jobs`);
    await queryRunner.query(`DROP TABLE opportunities`);
    await queryRunner.query(`DROP TABLE stages`);
    await queryRunner.query(`DROP TABLE owners`);
    await queryRunner.query(`DROP TABLE workspaces`);
  }
}
