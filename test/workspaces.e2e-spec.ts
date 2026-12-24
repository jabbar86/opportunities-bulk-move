import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DEFAULT_PIPELINE_STAGES } from '../src/workspaces/constants/default-pipeline-stages.js';

describe('Workspaces (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  function createWorkspace(body: Record<string, unknown>) {
    return request(app.getHttpServer()).post('/workspaces').send(body);
  }

  it('creates a workspace with the default pipeline', async () => {
    const { body } = await createWorkspace({ name: 'Acme' }).expect(201);

    expect(body.name).toBe('Acme');
    expect(body.workspacesPid).toEqual(expect.any(String));
    expect(
      body.stages.map((stage: { name: string; position: number }) => [
        stage.name,
        stage.position,
      ]),
    ).toEqual(DEFAULT_PIPELINE_STAGES.map((name, i) => [name, i + 1]));
  });

  it('creates a workspace with its own stages, returned in order by GET', async () => {
    const { body: created } = await createWorkspace({
      name: 'Custom',
      stages: ['Inbound', 'Demo', 'Won'],
    }).expect(201);

    const { body: fetched } = await request(app.getHttpServer())
      .get(`/workspaces/${created.workspacesPid}`)
      .expect(200);

    expect(fetched).toEqual(created);
    expect(fetched.stages.map((stage: { name: string }) => stage.name)).toEqual(
      ['Inbound', 'Demo', 'Won'],
    );
  });

  it('rejects invalid input; pacing comes from config, not the API', async () => {
    await createWorkspace({}).expect(400);
    await createWorkspace({ name: 'A', stages: [] }).expect(400);
    await createWorkspace({ name: 'A', stages: ['Won', 'Won'] }).expect(400);
    await createWorkspace({ name: 'A', bulkChunkSize: 10 }).expect(400);
  });

  it('returns 404 for an unknown workspace', async () => {
    await request(app.getHttpServer())
      .get('/workspaces/01a2a78c-e132-73c3-ac10-24fd79489c41')
      .expect(404);
  });

  it('supports the whole flow through the API: workspace, owner, opportunity, move', async () => {
    const server = app.getHttpServer();
    const { body: workspace } = await createWorkspace({ name: 'Flow' }).expect(
      201,
    );
    const header = { 'X-Workspace-Id': workspace.workspacesPid };
    const [newLead, contacted] = workspace.stages;

    const { body: owner } = await request(server)
      .post('/owners')
      .set(header)
      .send({ name: 'Ravi', email: 'ravi@flow.test' })
      .expect(201);
    const { body: opportunity } = await request(server)
      .post('/opportunities')
      .set(header)
      .send({
        stagesPid: newLead.stagesPid,
        ownersPid: owner.ownersPid,
        name: 'Deal',
        amountMinor: 5000,
        currency: 'USD',
      })
      .expect(201);
    const { body: moved } = await request(server)
      .post(`/opportunities/${opportunity.opportunitiesPid}/move`)
      .set(header)
      .send({ toStagesPid: contacted.stagesPid })
      .expect(200);

    expect(moved).toMatchObject({
      stagesPid: contacted.stagesPid,
      stageVersion: 1,
      ownersPid: owner.ownersPid,
    });
  });
});
