import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { BulkMoveFilter } from '../src/bulk-moves/interfaces/bulk-move-filter.interface.js';
import { BulkJobQueue } from '../src/bulk-moves/services/bulk-job-queue.service.js';
import { BulkJobRunner } from '../src/bulk-moves/services/bulk-job-runner.service.js';
import { SnapshotService } from '../src/bulk-moves/services/snapshot.service.js';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../src/config/bulk-move.config.js';
import { WorkerModule } from '../src/worker/worker.module.js';
import { createTenant, type Tenant } from './fixtures.js';

const CONFIG: BulkMoveConfig = {
  chunkSize: 500,
  chunkPauseMs: 0,
  maxItems: 10,
  leaseSeconds: 30,
  maxAttempts: 2,
  pollIntervalMs: 50,
};

interface JobState {
  status: string;
  total: number | null;
  failed_attempts: number;
  last_error: string | null;
  lease_expires_at: Date | null;
  next_run_due: boolean;
  finished: boolean;
}

describe('Bulk move worker (e2e)', () => {
  let dataSource: DataSource;
  let runner: BulkJobRunner;
  let queue: BulkJobQueue;
  let snapshots: SnapshotService;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(BULK_MOVE_CONFIG)
      .useValue(CONFIG)
      .compile();
    const app = await moduleRef.init();
    dataSource = app.get<DataSource>(getDataSourceToken());
    runner = app.get(BulkJobRunner);
    queue = app.get(BulkJobQueue);
    snapshots = app.get(SnapshotService);
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  // Inserts deals directly; each spec says which stage (by index) and any
  // column overrides.
  async function addDeals(
    tenant: Tenant,
    count: number,
    stage: number,
    columns: Partial<{
      status: string;
      currency: string;
      amount_minor: number;
      created_at: string;
    }> = {},
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO opportunities
         (workspaces_pid, stages_pid, owners_pid, name, amount_minor, currency, status, created_at)
       SELECT $1, $2, $3, 'Deal ' || n, $5, $6, $7, coalesce($8::timestamptz, now())
       FROM generate_series(1, $4::int) AS n`,
      [
        tenant.workspacesPid,
        tenant.stagesPids[stage],
        tenant.ownersPid,
        count,
        columns.amount_minor ?? 1000,
        columns.currency ?? 'INR',
        columns.status ?? 'open',
        columns.created_at ?? null,
      ],
    );
  }

  async function queueJob(
    tenant: Tenant,
    filter: BulkMoveFilter,
    targetStage = 1,
  ): Promise<string> {
    const [row] = await dataSource.query<{ bulk_jobs_pid: string }[]>(
      `INSERT INTO bulk_jobs
         (workspaces_pid, idempotency_key, request_hash, filter, target_stages_pid)
       VALUES ($1, $2, 'test', $3, $4) RETURNING bulk_jobs_pid`,
      [
        tenant.workspacesPid,
        randomUUID(),
        JSON.stringify(filter),
        tenant.stagesPids[targetStage],
      ],
    );
    return row.bulk_jobs_pid;
  }

  async function jobState(bulkJobsPid: string): Promise<JobState> {
    const [row] = await dataSource.query<JobState[]>(
      `SELECT status, total, failed_attempts, last_error, lease_expires_at,
              next_run_at <= now() AS next_run_due,
              finished_at IS NOT NULL AS finished
       FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
      [bulkJobsPid],
    );
    return row;
  }

  function items(bulkJobsPid: string) {
    return dataSource.query<
      {
        seq: number;
        opportunities_pid: string;
        expected_stage_version: number;
      }[]
    >(
      `SELECT seq, opportunities_pid, expected_stage_version
       FROM bulk_job_items WHERE bulk_jobs_pid = $1 ORDER BY seq`,
      [bulkJobsPid],
    );
  }

  describe('snapshot', () => {
    it('freezes the matching deals, numbered in pid order, leaving out those already in the target', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 4, 0);
      await addDeals(tenant, 2, 1); // already in the target stage
      await addDeals(tenant, 3, 2);
      const jobPid = await queueJob(tenant, {}, 1);

      expect(await runner.runOnce(tenant.workspacesPid)).toBe(true);

      expect(await jobState(jobPid)).toMatchObject({
        status: 'running',
        total: 7,
        failed_attempts: 0,
        lease_expires_at: null,
        next_run_due: true,
        finished: false,
      });
      const expected = await dataSource.query<
        { opportunities_pid: string; stage_version: number }[]
      >(
        `SELECT opportunities_pid, stage_version FROM opportunities
         WHERE workspaces_pid = $1 AND stages_pid <> $2
         ORDER BY opportunities_pid`,
        [tenant.workspacesPid, tenant.stagesPids[1]],
      );
      expect(await items(jobPid)).toEqual(
        expected.map((deal, i) => ({
          seq: i + 1,
          opportunities_pid: deal.opportunities_pid,
          expected_stage_version: deal.stage_version,
        })),
      );
    });

    it('applies every filter field and never includes another workspace', async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);
      const match = {
        status: 'open',
        currency: 'USD',
        amount_minor: 3000,
        created_at: '2026-03-15T00:00:00Z',
      };
      await addDeals(tenant, 3, 0, match);
      await addDeals(tenant, 1, 2, match); // wrong stage
      await addDeals(tenant, 1, 0, { ...match, status: 'won' });
      await addDeals(tenant, 1, 0, { ...match, currency: 'INR' });
      await addDeals(tenant, 1, 0, { ...match, amount_minor: 9000 });
      await addDeals(tenant, 1, 0, {
        ...match,
        created_at: '2025-01-01T00:00:00Z',
      });
      await addDeals(other, 5, 0, match);
      const jobPid = await queueJob(tenant, {
        stagesPid: tenant.stagesPids[0],
        ownersPid: tenant.ownersPid,
        status: 'open',
        currency: 'USD',
        amountMin: 1000,
        amountMax: 5000,
        createdFrom: '2026-01-01T00:00:00.000Z',
        createdTo: '2026-06-30T00:00:00.000Z',
      });

      await runner.runOnce(tenant.workspacesPid);

      expect((await jobState(jobPid)).total).toBe(3);
    });

    it('completes at once when nothing matches', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 3, 1); // all already in the target
      const jobPid = await queueJob(tenant, {}, 1);

      await runner.runOnce(tenant.workspacesPid);

      expect(await jobState(jobPid)).toMatchObject({
        status: 'completed',
        total: 0,
        finished: true,
      });
    });

    it('fails the job when the filter matches more than the limit', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, CONFIG.maxItems + 1, 0);
      const jobPid = await queueJob(tenant, {});

      await runner.runOnce(tenant.workspacesPid);

      expect(await jobState(jobPid)).toMatchObject({
        status: 'failed',
        total: null,
        last_error: `Filter matches more than ${CONFIG.maxItems} opportunities`,
        finished: true,
      });
      expect(await items(jobPid)).toEqual([]);
    });

    it('fails the job when the target stage was deleted after submission', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 2, 0);
      const jobPid = await queueJob(tenant, {}, 1);
      await dataSource.query(
        `UPDATE stages SET is_deleted = true WHERE stages_pid = $1`,
        [tenant.stagesPids[1]],
      );

      await runner.runOnce(tenant.workspacesPid);

      expect(await jobState(jobPid)).toMatchObject({
        status: 'failed',
        last_error: 'Target stage no longer exists',
      });
    });
  });

  describe('claiming', () => {
    it('runs one job per workspace at a time; the next waits in the queue', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 2, 0);
      const first = await queueJob(tenant, {});
      const second = await queueJob(tenant, {});

      await runner.runOnce(tenant.workspacesPid);
      // The first job is running, so the second may not start.
      expect(await runner.runOnce(tenant.workspacesPid)).toBe(false);

      expect((await jobState(first)).status).toBe('running');
      expect((await jobState(second)).status).toBe('queued');
    });

    it('lets a worker whose lease was taken over write nothing', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 2, 0);
      const jobPid = await queueJob(tenant, {});
      const stale = await queue.claim(tenant.workspacesPid);
      // The first worker stalls past its lease and a second one takes over.
      await dataSource.query(
        `UPDATE bulk_jobs SET lease_expires_at = now() - interval '1 second'
         WHERE bulk_jobs_pid = $1`,
        [jobPid],
      );
      const current = await queue.claim(tenant.workspacesPid);
      expect(current?.leaseEpoch).toBe((stale?.leaseEpoch ?? 0) + 1);

      expect(await snapshots.build(stale!)).toEqual({ kind: 'lost_lease' });
      expect(await queue.fail(stale!, 'stale worker')).toBe(false);
      expect(await items(jobPid)).toEqual([]);
      expect((await jobState(jobPid)).status).toBe('snapshotting');

      expect(await snapshots.build(current!)).toEqual({
        kind: 'built',
        total: 2,
      });
    });
  });

  describe('failures', () => {
    // Makes the snapshot's final UPDATE of this job fail, after its items
    // have been inserted in the same transaction: a crash mid-snapshot.
    async function breakSnapshotCommit(
      jobPid: string,
    ): Promise<() => Promise<void>> {
      const name = `fail_${jobPid.replaceAll('-', '_')}`;
      await dataSource.query(`
        CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.bulk_jobs_pid = '${jobPid}' AND NEW.total IS NOT NULL THEN
            RAISE EXCEPTION 'simulated crash';
          END IF;
          RETURN NEW;
        END $$`);
      await dataSource.query(
        `CREATE TRIGGER ${name} BEFORE UPDATE ON bulk_jobs
         FOR EACH ROW EXECUTE FUNCTION ${name}()`,
      );
      return async () => {
        await dataSource.query(`DROP TRIGGER ${name} ON bulk_jobs`);
        await dataSource.query(`DROP FUNCTION ${name}()`);
      };
    }

    it('rolls back a snapshot that fails part-way, then retries it after a backoff', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 3, 0);
      const jobPid = await queueJob(tenant, {});
      const repair = await breakSnapshotCommit(jobPid);

      try {
        await runner.runOnce(tenant.workspacesPid);
      } finally {
        await repair();
      }

      // Nothing from the failed attempt survives, and the retry is scheduled.
      expect(await items(jobPid)).toEqual([]);
      expect(await jobState(jobPid)).toMatchObject({
        status: 'snapshotting',
        total: null,
        failed_attempts: 1,
        last_error: expect.stringContaining('simulated crash'),
        lease_expires_at: null,
        next_run_due: false,
      });
      expect(await runner.runOnce(tenant.workspacesPid)).toBe(false);

      // Once the backoff has passed, the next attempt succeeds from scratch.
      await dataSource.query(
        `UPDATE bulk_jobs SET next_run_at = now() WHERE bulk_jobs_pid = $1`,
        [jobPid],
      );
      await runner.runOnce(tenant.workspacesPid);
      expect(await jobState(jobPid)).toMatchObject({
        status: 'running',
        total: 3,
        failed_attempts: 0,
      });
      expect(await items(jobPid)).toHaveLength(3);
    });

    it('fails the job after too many failures in a row', async () => {
      const tenant = await createTenant(dataSource);
      await addDeals(tenant, 1, 0);
      const jobPid = await queueJob(tenant, {});
      const build = vi
        .spyOn(snapshots, 'build')
        .mockRejectedValue(new Error('database unavailable'));

      try {
        for (let attempt = 0; attempt < CONFIG.maxAttempts; attempt++) {
          await dataSource.query(
            `UPDATE bulk_jobs SET next_run_at = now() WHERE bulk_jobs_pid = $1`,
            [jobPid],
          );
          await runner.runOnce(tenant.workspacesPid);
        }
      } finally {
        build.mockRestore();
      }

      expect(await jobState(jobPid)).toMatchObject({
        status: 'failed',
        failed_attempts: CONFIG.maxAttempts,
        last_error: 'database unavailable',
        finished: true,
      });
    });
  });
});
