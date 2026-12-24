import 'reflect-metadata';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { loadEnv } from '../config/load-env.js';
import { databaseOptions } from '../database/database.config.js';
import { verifyJob } from './job-checks.js';

// `npm run job:verify -- <bulkJobsPid>`: checks that a finished bulk move is
// correct (see job-checks.ts) and exits 1 if not.
loadEnv();

const bulkJobsPid = process.argv[2];
if (!bulkJobsPid || !isUUID(bulkJobsPid)) {
  console.error('Usage: npm run job:verify -- <bulkJobsPid>');
  process.exit(1);
}

const dataSource = new DataSource(databaseOptions());
await dataSource.initialize();
let failures = 0;
try {
  const [exists] = await dataSource.query<unknown[]>(
    `SELECT 1 FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
    [bulkJobsPid],
  );
  if (!exists) {
    console.error(`No bulk job ${bulkJobsPid}`);
    process.exit(1);
  }
  for (const result of await verifyJob(dataSource, bulkJobsPid)) {
    failures += result.ok ? 0 : 1;
    console.log(
      `${result.ok ? 'PASS' : 'FAIL'}  ${result.name}  (${result.detail})`,
    );
  }
} finally {
  await dataSource.destroy();
}
process.exit(failures === 0 ? 0 : 1);
