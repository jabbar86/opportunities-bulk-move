import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { BulkJob } from '../src/database/entities/bulk-job.entity.js';
import { createTenant, type Tenant } from './fixtures.js';

describe('Bulk moves (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    dataSource = app.get<DataSource>(getDataSourceToken());
  });

  afterAll(async () => {
    await app.close();
  });

  function submit(
    tenant: Tenant,
    key: string | undefined,
    body: Record<string, unknown>,
  ) {
    const req = request(app.getHttpServer())
      .post('/bulk-moves')
      .set('X-Workspace-Id', tenant.workspacesPid);
    if (key !== undefined) {
      req.set('Idempotency-Key', key);
    }
    return req.send(body);
  }

  function moveBody(tenant: Tenant, filter: Record<string, unknown> = {}) {
    return {
      filter: { stagesPid: tenant.stagesPids[0], ...filter },
      targetStagesPid: tenant.stagesPids[1],
    };
  }

  function jobCount(tenant: Tenant) {
    return dataSource
      .query<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM bulk_jobs WHERE workspaces_pid = $1`,
        [tenant.workspacesPid],
      )
      .then(([row]) => row.count);
  }

  it('queues a job and returns 202 with a handle to poll', async () => {
    const tenant = await createTenant(dataSource);

    const response = await submit(
      tenant,
      randomUUID(),
      moveBody(tenant, { status: 'open' }),
    ).expect(202);

    expect(response.body).toMatchObject({
      status: 'queued',
      state: 'queued',
      stateReason: 'Waiting for a worker',
      percent: null,
      ratePerSecond: null,
      startedAt: null,
      filter: { stagesPid: tenant.stagesPids[0], status: 'open' },
      targetStagesPid: tenant.stagesPids[1],
      total: null,
      processed: 0,
      moved: 0,
      skipped: 0,
      lastError: null,
    });
    expect(response.headers.location).toBe(
      `/bulk-moves/${response.body.bulkJobsPid}`,
    );

    const { body: polled } = await request(app.getHttpServer())
      .get(response.headers.location)
      .set('X-Workspace-Id', tenant.workspacesPid)
      .expect(200);
    expect(polled).toEqual(response.body);
  });

  it('reports waiting while another job in the workspace is active', async () => {
    const tenant = await createTenant(dataSource);
    await dataSource.query(
      `INSERT INTO bulk_jobs
         (workspaces_pid, idempotency_key, request_hash, filter, target_stages_pid, status, total)
       VALUES ($1, $2, 'x', '{}', $3, 'running', 10)`,
      [tenant.workspacesPid, randomUUID(), tenant.stagesPids[1]],
    );

    const { body } = await submit(
      tenant,
      randomUUID(),
      moveBody(tenant),
    ).expect(202);

    expect(body).toMatchObject({
      status: 'queued',
      state: 'waiting',
      stateReason: 'Waiting for another bulk move in this workspace to finish',
    });
  });

  describe('idempotency', () => {
    it('returns the same job with 200 when a request is retried', async () => {
      const tenant = await createTenant(dataSource);
      const key = randomUUID();

      const first = await submit(tenant, key, moveBody(tenant)).expect(202);
      const retry = await submit(tenant, key, moveBody(tenant)).expect(200);

      expect(retry.body.bulkJobsPid).toBe(first.body.bulkJobsPid);
      expect(await jobCount(tenant)).toBe(1);
    });

    it('treats equivalent requests as the same, regardless of date format', async () => {
      const tenant = await createTenant(dataSource);
      const key = randomUUID();

      const first = await submit(
        tenant,
        key,
        moveBody(tenant, { createdFrom: '2026-01-01' }),
      ).expect(202);
      const retry = await submit(
        tenant,
        key,
        moveBody(tenant, { createdFrom: '2026-01-01T00:00:00.000Z' }),
      ).expect(200);

      expect(retry.body.bulkJobsPid).toBe(first.body.bulkJobsPid);
    });

    it('creates exactly one job when the same request arrives concurrently', async () => {
      const tenant = await createTenant(dataSource);
      const key = randomUUID();

      const responses = await Promise.all(
        Array.from({ length: 10 }, () => submit(tenant, key, moveBody(tenant))),
      );

      const statuses = responses
        .map((response) => response.status)
        .sort((a, b) => a - b);
      expect(statuses).toEqual([
        200, 200, 200, 200, 200, 200, 200, 200, 200, 202,
      ]);
      expect(new Set(responses.map((r) => r.body.bulkJobsPid)).size).toBe(1);
      expect(await jobCount(tenant)).toBe(1);
    });

    it('answers from the winning job when a concurrent request inserts first', async () => {
      // Forces the race deterministically: the up-front lookup misses (as if
      // the other request had not committed yet), but by insert time the job
      // exists. Without ON CONFLICT DO NOTHING the insert would fail with a
      // unique violation and the client would get a 500.
      const tenant = await createTenant(dataSource);
      const key = randomUUID();
      const first = await submit(tenant, key, moveBody(tenant)).expect(202);
      const jobs = app.get<Repository<BulkJob>>(getRepositoryToken(BulkJob));
      const lookup = vi.spyOn(jobs, 'findOneBy').mockResolvedValueOnce(null);

      try {
        const retry = await submit(tenant, key, moveBody(tenant)).expect(200);
        expect(retry.body.bulkJobsPid).toBe(first.body.bulkJobsPid);
      } finally {
        lookup.mockRestore();
      }
      expect(await jobCount(tenant)).toBe(1);
    });

    it('rejects the same key with a different request', async () => {
      const tenant = await createTenant(dataSource);
      const key = randomUUID();
      await submit(tenant, key, moveBody(tenant)).expect(202);

      await submit(tenant, key, moveBody(tenant, { status: 'won' })).expect(
        409,
      );
      expect(await jobCount(tenant)).toBe(1);
    });

    it('scopes keys to the workspace', async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);
      const key = randomUUID();

      const first = await submit(tenant, key, moveBody(tenant)).expect(202);
      const second = await submit(other, key, moveBody(other)).expect(202);

      expect(second.body.bulkJobsPid).not.toBe(first.body.bulkJobsPid);
    });

    it('answers a retry from the original job even if the target stage was deleted since', async () => {
      const tenant = await createTenant(dataSource);
      const key = randomUUID();
      const first = await submit(tenant, key, moveBody(tenant)).expect(202);
      await dataSource.query(
        `UPDATE stages SET is_deleted = true WHERE stages_pid = $1`,
        [tenant.stagesPids[1]],
      );

      const retry = await submit(tenant, key, moveBody(tenant)).expect(200);

      expect(retry.body.bulkJobsPid).toBe(first.body.bulkJobsPid);
    });
  });

  describe('validation', () => {
    it('requires the Idempotency-Key header', async () => {
      const tenant = await createTenant(dataSource);

      await submit(tenant, undefined, moveBody(tenant)).expect(400);
      await submit(tenant, 'x'.repeat(256), moveBody(tenant)).expect(400);
    });

    it('rejects invalid filters', async () => {
      const tenant = await createTenant(dataSource);
      const invalid = [
        { amountMin: 100 }, // a value range needs a currency
        { amountMin: 500, amountMax: 100, currency: 'INR' },
        { createdFrom: '2026-02-01', createdTo: '2026-01-01' },
        { status: 'pending' },
        { createdFrom: 'yesterday' },
        { region: 'EU' }, // unknown field
      ];

      for (const filter of invalid) {
        await submit(tenant, randomUUID(), moveBody(tenant, filter)).expect(
          400,
        );
      }
      expect(await jobCount(tenant)).toBe(0);
    });

    it('rejects a target stage from another workspace', async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);

      await submit(tenant, randomUUID(), {
        filter: {},
        targetStagesPid: other.stagesPids[0],
      }).expect(422);
    });
  });

  it("does not show another workspace's job", async () => {
    const tenant = await createTenant(dataSource);
    const other = await createTenant(dataSource);
    const { body } = await submit(
      tenant,
      randomUUID(),
      moveBody(tenant),
    ).expect(202);

    await request(app.getHttpServer())
      .get(`/bulk-moves/${body.bulkJobsPid}`)
      .set('X-Workspace-Id', other.workspacesPid)
      .expect(404);
  });
});
