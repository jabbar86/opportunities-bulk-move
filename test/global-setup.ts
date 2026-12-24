import { DataSource } from 'typeorm';
import { appEnv } from '../src/config/app-env.js';
import { databaseOptions } from '../src/database/database.config.js';
import { runMigrations } from '../src/database/run-migrations.js';
import { TEST_SCHEMA } from './test-schema.js';

// Recreates the test schema once per run and migrates it, so every run starts
// with empty tables on the latest schema. It is left in place afterwards so a
// failed run can be inspected.
export default async function setup(): Promise<void> {
  const env = appEnv();
  if (env !== 'local' && env !== 'test') {
    throw new Error(
      `Refusing to run tests with APP_ENV=${env}; use local or test`,
    );
  }

  const dataSource = new DataSource(databaseOptions('public'));
  await dataSource.initialize();
  try {
    await dataSource.query(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
    await dataSource.query(`CREATE SCHEMA ${TEST_SCHEMA}`);
  } finally {
    await dataSource.destroy();
  }

  await runMigrations(TEST_SCHEMA);
}
