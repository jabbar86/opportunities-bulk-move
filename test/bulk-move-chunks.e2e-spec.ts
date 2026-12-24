import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { setTimeout as delay } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { BulkJobQueue } from '../src/bulk-moves/services/bulk-job-queue.service.js';
import { BulkJobRunner } from '../src/bulk-moves/services/bulk-job-runner.service.js';
import { ChunkService } from '../src/bulk-moves/services/chunk.service.js';
import {
  BULK_MOVE_CONFIG,
  type BulkMoveConfig,
} from '../src/config/bulk-move.config.js';
import { WorkerModule } from '../src/worker/worker.module.js';
import { addDeals, createTenant, queueJob, type Tenant } from './fixtures.js';

const CONFIG: BulkMoveConfig = {
  chunkSize: 10,
  chunkPauseMs: 0,
  maxItems: 1000,
  leaseSeconds: 30,
  maxAttempts: 3,
  pollIntervalMs: 50,
  slowAfterSeconds: 10,
  stuckAfterSeconds: 60,
};

interface JobRow {
  status: string;
  total: number | null;
  processed: number;
  moved: number;
  skipped: number;
  failed_attempts: number;
  finished: boolean;
}

describe('Bulk move chunks (e2e)', () => {
  let dataSource: DataSource;
  let runner: BulkJobRunner;
  let queue: BulkJobQueue;
  let chunks: ChunkService;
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
    chunks = app.get(ChunkService);
    close = () => app.close();
  });

  afterAll(async () => {
    await close();
  });

  async function job(bulkJobsPid: string): Promise<JobRow> {
    const [row] = await dataSource.query<JobRow[]>(
      `SELECT status, total, cursor_seq AS processed, moved_count AS moved,
              skipped_count AS skipped, failed_attempts,
              finished_at IS NOT NULL AS finished
       FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
      [bulkJobsPid],
    );
    return row;
  }

  async function runToEnd(tenant: Tenant, bulkJobsPid: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const { status } = await job(bulkJobsPid);
      if (status === 'completed' || status === 'failed') {
        return;
      }
      await runner.runOnce(tenant.workspacesPid);
    }
    throw new Error('job did not finish');
  }

  function dealsIn(tenant: Tenant, stage: number) {
    return dataSource.query<
      { opportunities_pid: string; stage_version: number }[]
    >(
      `SELECT opportunities_pid, stage_version FROM opportunities
       WHERE workspaces_pid = $1 AND stages_pid = $2 ORDER BY opportunities_pid`,
      [tenant.workspacesPid, tenant.stagesPids[stage]],
    );
  }

  function jobTransitions(bulkJobsPid: string) {
    return dataSource.query<
      { opportunities_pid: string; from_stages_pid: string }[]
    >(
      `SELECT opportunities_pid, from_stages_pid FROM stage_transitions_logs
       WHERE bulk_jobs_pid = $1`,
      [bulkJobsPid],
    );
  }

  async function outcomes(
    bulkJobsPid: string,
  ): Promise<Record<string, string | null>> {
    const rows = await dataSource.query<
      { opportunities_pid: string; outcome: string | null }[]
    >(
      `SELECT opportunities_pid, outcome FROM bulk_job_items WHERE bulk_jobs_pid = $1`,
      [bulkJobsPid],
    );
    return Object.fromEntries(
      rows.map((r) => [r.opportunities_pid, r.outcome]),
    );
  }

  // Simulates a user moving a deal by hand, as POST /opportunities/:pid/move
  // does: new stage, stage_version + 1.
  async function moveByHand(tenant: Tenant, pid: string, stage: number) {
    await dataSource.query(
      `UPDATE opportunities
       SET stages_pid = $3, stage_version = stage_version + 1
       WHERE workspaces_pid = $1 AND opportunities_pid = $2`,
      [tenant.workspacesPid, pid, tenant.stagesPids[stage]],
    );
  }

  it('moves every deal chunk by chunk, logging each move exactly once', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 25, 0);
    const jobPid = await queueJob(dataSource, tenant, {
      stagesPid: tenant.stagesPids[0],
    });

    await runner.runOnce(tenant.workspacesPid); // snapshot
    await runner.runOnce(tenant.workspacesPid); // first chunk
    expect(await job(jobPid)).toMatchObject({
      status: 'running',
      total: 25,
      processed: 10,
      moved: 10,
    });

    await runToEnd(tenant, jobPid);

    expect(await job(jobPid)).toEqual({
      status: 'completed',
      total: 25,
      processed: 25,
      moved: 25,
      skipped: 0,
      failed_attempts: 0,
      finished: true,
    });
    const moved = await dealsIn(tenant, 1);
    expect(moved).toHaveLength(25);
    expect(moved.every((deal) => deal.stage_version === 1)).toBe(true);
    const transitions = await jobTransitions(jobPid);
    expect(transitions).toHaveLength(25);
    expect(new Set(transitions.map((t) => t.opportunities_pid)).size).toBe(25);
    expect(
      transitions.every((t) => t.from_stages_pid === tenant.stagesPids[0]),
    ).toBe(true);
  });

  it('never overwrites a deal changed by hand after the snapshot', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 10, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    const [elsewhere, intoTarget, removed] = (await dealsIn(tenant, 0)).map(
      (deal) => deal.opportunities_pid,
    );
    await moveByHand(tenant, elsewhere, 2);
    await moveByHand(tenant, intoTarget, 1);
    await dataSource.query(
      `DELETE FROM opportunities WHERE opportunities_pid = $1`,
      [removed],
    );

    await runToEnd(tenant, jobPid);

    const result = await outcomes(jobPid);
    expect(result[elsewhere]).toBe('skipped_conflict');
    expect(result[intoTarget]).toBe('skipped_already_in_target');
    expect(result[removed]).toBe('skipped_not_found');
    expect(Object.values(result).filter((o) => o === 'moved')).toHaveLength(7);
    expect(await job(jobPid)).toMatchObject({
      status: 'completed',
      moved: 7,
      skipped: 3,
      processed: 10,
    });
    // The manual move stands: still in stage 2, version bumped once.
    expect(await dealsIn(tenant, 2)).toEqual([
      { opportunities_pid: elsewhere, stage_version: 1 },
    ]);
    expect(
      (await jobTransitions(jobPid)).map((t) => t.opportunities_pid),
    ).not.toContain(elsewhere);
  });

  it('waits for a manual move in flight on the same deal, then lets it win', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 5, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    const [contested] = (await dealsIn(tenant, 0)).map(
      (d) => d.opportunities_pid,
    );

    // A manual move has locked and changed the deal but not committed yet.
    const manual = dataSource.createQueryRunner();
    await manual.connect();
    await manual.startTransaction();
    await manual.query(
      `SELECT 1 FROM opportunities WHERE opportunities_pid = $1 FOR UPDATE`,
      [contested],
    );
    await manual.query(
      `UPDATE opportunities SET stages_pid = $2, stage_version = stage_version + 1
       WHERE opportunities_pid = $1`,
      [contested, tenant.stagesPids[2]],
    );

    let chunkDone = false;
    const chunk = runner.runOnce(tenant.workspacesPid).then(() => {
      chunkDone = true;
    });
    await delay(300);
    expect(chunkDone).toBe(false); // blocked on the deal's row lock

    await manual.commitTransaction();
    await manual.release();
    await chunk;

    expect((await outcomes(jobPid))[contested]).toBe('skipped_conflict');
    expect(await dealsIn(tenant, 2)).toEqual([
      { opportunities_pid: contested, stage_version: 1 },
    ]);
    expect(await job(jobPid)).toMatchObject({ moved: 4, skipped: 1 });
  });

  it('resumes after a crash mid-chunk without losing or repeating a move', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 25, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    await runner.runOnce(tenant.workspacesPid); // chunk 1: seq 1-10

    // Chunk 2 crashes at its very last statement, after its deals were
    // updated and logged in the same transaction.
    const name = `crash_${jobPid.replaceAll('-', '_')}`;
    await dataSource.query(`
      CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.bulk_jobs_pid = '${jobPid}' AND NEW.cursor_seq = 20 THEN
          RAISE EXCEPTION 'worker killed';
        END IF;
        RETURN NEW;
      END $$`);
    await dataSource.query(
      `CREATE TRIGGER ${name} BEFORE UPDATE ON bulk_jobs
       FOR EACH ROW EXECUTE FUNCTION ${name}()`,
    );
    try {
      await runner.runOnce(tenant.workspacesPid);
    } finally {
      await dataSource.query(`DROP TRIGGER ${name} ON bulk_jobs`);
      await dataSource.query(`DROP FUNCTION ${name}()`);
    }

    // The half-applied state is exactly chunk 1: nothing of chunk 2 stuck.
    expect(await job(jobPid)).toMatchObject({
      status: 'running',
      processed: 10,
      moved: 10,
      failed_attempts: 1,
    });
    expect(await dealsIn(tenant, 1)).toHaveLength(10);
    expect(await jobTransitions(jobPid)).toHaveLength(10);

    // A worker picks it up again after the backoff and finishes the job.
    await dataSource.query(
      `UPDATE bulk_jobs SET next_run_at = now() WHERE bulk_jobs_pid = $1`,
      [jobPid],
    );
    await runToEnd(tenant, jobPid);

    expect(await job(jobPid)).toMatchObject({
      status: 'completed',
      processed: 25,
      moved: 25,
      skipped: 0,
    });
    const moved = await dealsIn(tenant, 1);
    expect(moved).toHaveLength(25);
    expect(moved.every((deal) => deal.stage_version === 1)).toBe(true);
    const transitions = await jobTransitions(jobPid);
    expect(transitions).toHaveLength(25);
    expect(new Set(transitions.map((t) => t.opportunities_pid)).size).toBe(25);
  });

  it('lets a worker whose lease was taken over move nothing', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 5, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    const stale = await queue.claim(tenant.workspacesPid);
    await dataSource.query(
      `UPDATE bulk_jobs SET lease_expires_at = now() - interval '1 second'
       WHERE bulk_jobs_pid = $1`,
      [jobPid],
    );
    const current = await queue.claim(tenant.workspacesPid);

    expect(await chunks.process(stale!)).toEqual({ kind: 'lost_lease' });
    expect(await dealsIn(tenant, 1)).toEqual([]);

    expect(await chunks.process(current!)).toMatchObject({
      kind: 'processed',
      moved: 5,
      completed: true,
    });
  });

  it('paces chunks: the job is not due again until the pause has passed', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 25, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    const paced = new ChunkService(dataSource, {
      ...CONFIG,
      chunkPauseMs: 5000,
    });

    const claimed = await queue.claim(tenant.workspacesPid);
    await paced.process(claimed!);

    expect(await runner.runOnce(tenant.workspacesPid)).toBe(false);
    const due = await queue.nextDueInMs(tenant.workspacesPid);
    expect(due).toBeGreaterThan(4000);
    expect(due).toBeLessThanOrEqual(5000);
    expect((await job(jobPid)).processed).toBe(10);
  });

  it('gives a slow chunk its full pause, counted from the end of its work', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 25, 0);
    await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    const paced = new ChunkService(dataSource, {
      ...CONFIG,
      chunkPauseMs: 2000,
    });
    const claimed = await queue.claim(tenant.workspacesPid);

    // Make the chunk slow by holding the lock on one of its deals.
    const [locked] = await dealsIn(tenant, 0);
    const blocker = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    await blocker.query(
      `SELECT 1 FROM opportunities WHERE opportunities_pid = $1 FOR UPDATE`,
      [locked.opportunities_pid],
    );
    const chunk = paced.process(claimed!);
    await delay(1000);
    await blocker.rollbackTransaction();
    await blocker.release();
    await chunk;

    // Counted from the start of the chunk, only about 1000 ms would be left.
    const due = await queue.nextDueInMs(tenant.workspacesPid);
    expect(due).toBeGreaterThan(1500);
    expect(due).toBeLessThanOrEqual(2000);
  });

  it('skips the rest when the target stage is deleted mid-job', async () => {
    const tenant = await createTenant(dataSource);
    await addDeals(dataSource, tenant, 15, 0);
    const jobPid = await queueJob(dataSource, tenant, {}, 1);
    await runner.runOnce(tenant.workspacesPid); // snapshot
    await runner.runOnce(tenant.workspacesPid); // chunk 1 moves 10
    await dataSource.query(
      `UPDATE stages SET is_deleted = true WHERE stages_pid = $1`,
      [tenant.stagesPids[1]],
    );

    await runToEnd(tenant, jobPid);

    expect(await job(jobPid)).toMatchObject({
      status: 'completed',
      moved: 10,
      skipped: 5,
    });
    const reasons = Object.values(await outcomes(jobPid));
    expect(reasons.filter((r) => r === 'skipped_target_deleted')).toHaveLength(
      5,
    );
  });
});
