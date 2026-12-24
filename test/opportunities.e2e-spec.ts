import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { createTenant, type Tenant } from './fixtures.js';

describe('Opportunities (e2e)', () => {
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

  function create(tenant: Tenant, body: Record<string, unknown> = {}) {
    return request(app.getHttpServer())
      .post('/opportunities')
      .set('X-Workspace-Id', tenant.workspacesPid)
      .send({
        stagesPid: tenant.stagesPids[0],
        ownersPid: tenant.ownersPid,
        name: 'Deal',
        amountMinor: 150000,
        currency: 'INR',
        ...body,
      });
  }

  function move(
    workspacesPid: string,
    opportunitiesPid: string,
    body: Record<string, unknown>,
  ) {
    return request(app.getHttpServer())
      .post(`/opportunities/${opportunitiesPid}/move`)
      .set('X-Workspace-Id', workspacesPid)
      .send(body);
  }

  function transitionsOf(opportunitiesPid: string) {
    return dataSource.query<
      {
        from_stages_pid: string;
        to_stages_pid: string;
        stage_version: number;
      }[]
    >(
      `SELECT from_stages_pid, to_stages_pid, stage_version
       FROM stage_transitions_logs WHERE opportunities_pid = $1
       ORDER BY stage_version`,
      [opportunitiesPid],
    );
  }

  describe('POST /opportunities', () => {
    it('creates an opportunity in the given stage', async () => {
      const tenant = await createTenant(dataSource);

      const response = await create(tenant).expect(201);

      expect(response.body).toMatchObject({
        stagesPid: tenant.stagesPids[0],
        ownersPid: tenant.ownersPid,
        name: 'Deal',
        amountMinor: 150000,
        currency: 'INR',
        status: 'open',
        stageVersion: 0,
      });
      expect(response.body.opportunitiesPid).toEqual(expect.any(String));
    });

    it('requires a UUID X-Workspace-Id header', async () => {
      const tenant = await createTenant(dataSource);

      await request(app.getHttpServer())
        .post('/opportunities')
        .send({})
        .expect(400);
      await create({ ...tenant, workspacesPid: 'not-a-uuid' }).expect(400);
    });

    it('rejects invalid input and unknown fields', async () => {
      const tenant = await createTenant(dataSource);

      await create(tenant, { currency: 'inr' }).expect(400);
      await create(tenant, { amountMinor: -1 }).expect(400);
      await create(tenant, { status: 'pending' }).expect(400);
      await create(tenant, { stageVersion: 5 }).expect(400);
    });

    it("rejects another workspace's stage or owner", async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);

      await create(tenant, { stagesPid: other.stagesPids[0] }).expect(422);
      await create(tenant, { ownersPid: other.ownersPid }).expect(422);
    });
  });

  describe('POST /opportunities/:pid/move', () => {
    it('moves the deal, bumps stage_version and records the transition', async () => {
      const tenant = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);

      const { body: moved } = await move(
        tenant.workspacesPid,
        created.opportunitiesPid,
        { toStagesPid: tenant.stagesPids[1] },
      ).expect(200);

      expect(moved).toMatchObject({
        stagesPid: tenant.stagesPids[1],
        stageVersion: 1,
      });
      expect(await transitionsOf(created.opportunitiesPid)).toEqual([
        {
          from_stages_pid: tenant.stagesPids[0],
          to_stages_pid: tenant.stagesPids[1],
          stage_version: 1,
        },
      ]);
    });

    it('treats a move to the current stage as a no-op', async () => {
      const tenant = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);

      const { body } = await move(
        tenant.workspacesPid,
        created.opportunitiesPid,
        { toStagesPid: tenant.stagesPids[0] },
      ).expect(200);

      expect(body.stageVersion).toBe(0);
      expect(await transitionsOf(created.opportunitiesPid)).toEqual([]);
    });

    it('returns 409 when expectedStageVersion is stale', async () => {
      const tenant = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);
      await move(tenant.workspacesPid, created.opportunitiesPid, {
        toStagesPid: tenant.stagesPids[1],
      }).expect(200);

      await move(tenant.workspacesPid, created.opportunitiesPid, {
        toStagesPid: tenant.stagesPids[2],
        expectedStageVersion: 0,
      }).expect(409);
    });

    it("cannot move another workspace's deal or into its stage", async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);

      await move(other.workspacesPid, created.opportunitiesPid, {
        toStagesPid: other.stagesPids[1],
      }).expect(404);
      await move(tenant.workspacesPid, created.opportunitiesPid, {
        toStagesPid: other.stagesPids[1],
      }).expect(422);
    });

    it('keeps stage_version and the transition log consistent under concurrent moves', async () => {
      const tenant = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);

      // Alternate targets so some requests are real moves and some no-ops,
      // in whatever order the database serialises them.
      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          move(tenant.workspacesPid, created.opportunitiesPid, {
            toStagesPid: tenant.stagesPids[1 + (i % 2)],
          }),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual(
        Array(10).fill(200),
      );

      const [row] = await dataSource.query<{ stage_version: number }[]>(
        `SELECT stage_version FROM opportunities WHERE opportunities_pid = $1`,
        [created.opportunitiesPid],
      );
      const transitions = await transitionsOf(created.opportunitiesPid);
      // One transition per version bump, numbered 1..n with no gaps, and each
      // one starts where the previous one ended.
      expect(transitions.map((t) => t.stage_version)).toEqual(
        Array.from({ length: row.stage_version }, (_, i) => i + 1),
      );
      transitions.slice(1).forEach((transition, i) => {
        expect(transition.from_stages_pid).toBe(transitions[i].to_stages_pid);
      });
    });

    it('lets exactly one of several moves with the same expectedStageVersion win', async () => {
      const tenant = await createTenant(dataSource);
      const { body: created } = await create(tenant).expect(201);

      const responses = await Promise.all(
        [1, 2, 1, 2, 1].map((stage) =>
          move(tenant.workspacesPid, created.opportunitiesPid, {
            toStagesPid: tenant.stagesPids[stage],
            expectedStageVersion: 0,
          }),
        ),
      );

      const statuses = responses
        .map((response) => response.status)
        .sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409, 409, 409, 409]);
      expect(await transitionsOf(created.opportunitiesPid)).toHaveLength(1);
    });
  });

  describe('GET /stages/:pid/opportunities', () => {
    function list(tenant: Tenant, query: Record<string, string | number> = {}) {
      return request(app.getHttpServer())
        .get(`/stages/${tenant.stagesPids[0]}/opportunities`)
        .set('X-Workspace-Id', tenant.workspacesPid)
        .query(query);
    }

    it('pages through every deal exactly once, newest first, including timestamp ties', async () => {
      const tenant = await createTenant(dataSource);
      for (let i = 0; i < 7; i++) {
        await create(tenant, { name: `Deal ${i}` }).expect(201);
      }
      // Give four deals the same created_at, so ordering must fall back to
      // the pid tiebreaker across page boundaries.
      await dataSource.query(
        `UPDATE opportunities SET created_at = '2026-01-01T00:00:00.123456Z'
         WHERE opportunities_pid IN (
           SELECT opportunities_pid FROM opportunities
           WHERE workspaces_pid = $1 ORDER BY opportunities_pid LIMIT 4)`,
        [tenant.workspacesPid],
      );

      const seen: string[] = [];
      const pageSizes: number[] = [];
      let cursor: string | null = null;
      do {
        const query: Record<string, string | number> = { limit: 3 };
        if (cursor) {
          query.cursor = cursor;
        }
        const response = await list(tenant, query).expect(200);
        const body = response.body as {
          data: { opportunitiesPid: string }[];
          nextCursor: string | null;
        };
        pageSizes.push(body.data.length);
        seen.push(
          ...body.data.map(
            (deal: { opportunitiesPid: string }) => deal.opportunitiesPid,
          ),
        );
        cursor = body.nextCursor;
      } while (cursor);

      const expected = await dataSource.query<{ opportunities_pid: string }[]>(
        `SELECT opportunities_pid FROM opportunities WHERE workspaces_pid = $1
         ORDER BY created_at DESC, opportunities_pid DESC`,
        [tenant.workspacesPid],
      );
      expect(pageSizes).toEqual([3, 3, 1]);
      expect(seen).toEqual(expected.map((row) => row.opportunities_pid));
    });

    it("does not show another workspace's deals", async () => {
      const tenant = await createTenant(dataSource);
      const other = await createTenant(dataSource);
      await create(tenant).expect(201);

      const { body } = await request(app.getHttpServer())
        .get(`/stages/${tenant.stagesPids[0]}/opportunities`)
        .set('X-Workspace-Id', other.workspacesPid)
        .expect(200);

      expect(body).toEqual({ data: [], nextCursor: null });
    });

    it('rejects an invalid cursor or limit', async () => {
      const tenant = await createTenant(dataSource);

      await list(tenant, { cursor: 'garbage' }).expect(400);
      await list(tenant, { limit: 0 }).expect(400);
      await list(tenant, { limit: 101 }).expect(400);
    });
  });
});
