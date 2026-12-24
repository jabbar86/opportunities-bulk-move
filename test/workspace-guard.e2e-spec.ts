import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { createTenant, type Tenant } from './fixtures.js';

describe('X-Workspace-Id guard (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let tenant: Tenant;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    dataSource = app.get<DataSource>(getDataSourceToken());
    tenant = await createTenant(dataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  // Every tenant-scoped endpoint, with otherwise valid input.
  const endpoints = () =>
    [
      ['GET /owners', () => request(app.getHttpServer()).get('/owners')],
      [
        'POST /owners',
        () =>
          request(app.getHttpServer())
            .post('/owners')
            .send({ name: 'A', email: 'a@b.test' }),
      ],
      [
        'POST /opportunities',
        () =>
          request(app.getHttpServer()).post('/opportunities').send({
            stagesPid: tenant.stagesPids[0],
            ownersPid: tenant.ownersPid,
            name: 'Deal',
            amountMinor: 100,
            currency: 'INR',
          }),
      ],
      [
        'POST /opportunities/:pid/move',
        () =>
          request(app.getHttpServer())
            .post(`/opportunities/${randomUUID()}/move`)
            .send({ toStagesPid: tenant.stagesPids[1] }),
      ],
      [
        'GET /stages/:pid/opportunities',
        () =>
          request(app.getHttpServer()).get(
            `/stages/${tenant.stagesPids[0]}/opportunities`,
          ),
      ],
      [
        'POST /bulk-moves',
        () =>
          request(app.getHttpServer())
            .post('/bulk-moves')
            .set('Idempotency-Key', randomUUID())
            .send({ filter: {}, targetStagesPid: tenant.stagesPids[1] }),
      ],
      [
        'GET /bulk-moves/:pid',
        () => request(app.getHttpServer()).get(`/bulk-moves/${randomUUID()}`),
      ],
    ] as const;

  it('rejects a workspace that does not exist with 404 on every endpoint', async () => {
    const unknown = randomUUID();
    for (const [name, call] of endpoints()) {
      const response = await call().set('X-Workspace-Id', unknown);
      expect([name, response.status, response.body.message]).toEqual([
        name,
        404,
        'Workspace not found',
      ]);
    }
  });

  it('treats a soft-deleted workspace as not found', async () => {
    const deleted = await createTenant(dataSource);
    await dataSource.query(
      `UPDATE workspaces SET is_deleted = true WHERE workspaces_pid = $1`,
      [deleted.workspacesPid],
    );

    const response = await request(app.getHttpServer())
      .get('/owners')
      .set('X-Workspace-Id', deleted.workspacesPid);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Workspace not found');
  });

  it('rejects a missing or malformed header with 400 on every endpoint', async () => {
    for (const [name, call] of endpoints()) {
      const missing = await call();
      const malformed = await call().set('X-Workspace-Id', 'not-a-uuid');
      expect([name, missing.status, malformed.status]).toEqual([
        name,
        400,
        400,
      ]);
    }
  });

  it('lets a request for an existing workspace through', async () => {
    await request(app.getHttpServer())
      .get('/owners')
      .set('X-Workspace-Id', tenant.workspacesPid)
      .expect(200);
  });
});
