import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { TEST_SCHEMA } from './test-schema.js';

describe('Database connection (e2e)', () => {
  let app: INestApplication;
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

  it('connects to the test schema on Postgres 18', async () => {
    const [row] = await dataSource.query<
      { database: string; schema: string; version: string }[]
    >(
      `SELECT current_database() AS database, current_schema() AS schema,
              current_setting('server_version') AS version`,
    );

    expect(row.database).toBe('opportunities');
    expect(row.schema).toBe(TEST_SCHEMA);
    expect(row.version).toMatch(/^18\./);
  });
});
