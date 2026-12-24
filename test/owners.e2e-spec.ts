import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { createTenant, type Tenant } from './fixtures.js';

describe('Owners (e2e)', () => {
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

  function createOwner(workspacesPid: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/owners')
      .set('X-Workspace-Id', workspacesPid)
      .send(body);
  }

  function listOwners(
    workspacesPid: string,
    query: Record<string, string | number> = {},
  ) {
    return request(app.getHttpServer())
      .get('/owners')
      .set('X-Workspace-Id', workspacesPid)
      .query(query);
  }

  it('creates an owner and returns it by pid', async () => {
    const tenant = await createTenant(dataSource);

    const { body: created } = await createOwner(tenant.workspacesPid, {
      name: 'Ravi Kumar',
      email: 'Ravi@Acme.test',
    }).expect(201);

    expect(created).toMatchObject({
      name: 'Ravi Kumar',
      email: 'ravi@acme.test',
    });
    const { body: fetched } = await request(app.getHttpServer())
      .get(`/owners/${created.ownersPid}`)
      .set('X-Workspace-Id', tenant.workspacesPid)
      .expect(200);
    expect(fetched).toEqual(created);
  });

  it('rejects a duplicate email in the same workspace, ignoring case', async () => {
    const tenant = await createTenant(dataSource);
    const other = await createTenant(dataSource);
    await createOwner(tenant.workspacesPid, {
      name: 'A',
      email: 'sam@acme.test',
    }).expect(201);

    await createOwner(tenant.workspacesPid, {
      name: 'B',
      email: 'SAM@acme.test',
    }).expect(409);
    // The same email is fine in another workspace.
    await createOwner(other.workspacesPid, {
      name: 'C',
      email: 'sam@acme.test',
    }).expect(201);
  });

  it('rejects invalid input', async () => {
    const tenant = await createTenant(dataSource);

    await createOwner(tenant.workspacesPid, {
      name: 'A',
      email: 'nope',
    }).expect(400);
    await createOwner(tenant.workspacesPid, { email: 'a@b.test' }).expect(400);
    await createOwner(tenant.workspacesPid, {
      name: 'A',
      email: 'a@b.test',
      isDeleted: true,
    }).expect(400);
  });

  it("does not return another workspace's owner", async () => {
    const tenant = await createTenant(dataSource);
    const other = await createTenant(dataSource);

    await request(app.getHttpServer())
      .get(`/owners/${tenant.ownersPid}`)
      .set('X-Workspace-Id', other.workspacesPid)
      .expect(404);
  });

  it('lists active owners oldest first, page by page', async () => {
    const tenant = await createTenant(dataSource);
    for (let i = 0; i < 4; i++) {
      await createOwner(tenant.workspacesPid, {
        name: `Owner ${i}`,
        email: `owner${i}@acme.test`,
      }).expect(201);
    }
    await dataSource.query(
      `UPDATE owners SET is_deleted = true
       WHERE workspaces_pid = $1 AND email = 'owner2@acme.test'`,
      [tenant.workspacesPid],
    );

    const first = await listOwners(tenant.workspacesPid, { limit: 2 }).expect(
      200,
    );
    const second = await listOwners(tenant.workspacesPid, {
      limit: 2,
      cursor: first.body.nextCursor,
    }).expect(200);

    // The fixture's owner comes first; the soft-deleted owner is skipped.
    const emails = [...first.body.data, ...second.body.data].map(
      (owner: { email: string }) => owner.email,
    );
    expect(emails).toEqual([
      'owner@test.local',
      'owner0@acme.test',
      'owner1@acme.test',
      'owner3@acme.test',
    ]);
    expect(second.body.nextCursor).toBeNull();
    await listOwners(tenant.workspacesPid, { cursor: 'garbage' }).expect(400);
  });

  describe('with opportunities', () => {
    function createOpportunity(tenant: Tenant, ownersPid: string) {
      return request(app.getHttpServer())
        .post('/opportunities')
        .set('X-Workspace-Id', tenant.workspacesPid)
        .send({
          stagesPid: tenant.stagesPids[0],
          ownersPid,
          name: 'Deal',
          amountMinor: 1000,
          currency: 'USD',
        });
    }

    it('assigns an owner created through the API to a new opportunity', async () => {
      const tenant = await createTenant(dataSource);
      const { body: owner } = await createOwner(tenant.workspacesPid, {
        name: 'Ravi',
        email: 'ravi@acme.test',
      }).expect(201);

      const { body: opportunity } = await createOpportunity(
        tenant,
        owner.ownersPid,
      ).expect(201);

      expect(opportunity.ownersPid).toBe(owner.ownersPid);
    });

    it('refuses a soft-deleted owner', async () => {
      const tenant = await createTenant(dataSource);
      await dataSource.query(
        `UPDATE owners SET is_deleted = true WHERE owners_pid = $1`,
        [tenant.ownersPid],
      );

      await createOpportunity(tenant, tenant.ownersPid).expect(422);
    });
  });
});
