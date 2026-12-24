import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { appEnv } from '../config/app-env.js';
import { loadEnv } from '../config/load-env.js';
import { databaseOptions } from './database.config.js';
import { seeders } from './seeders/index.js';

// Entry point for `npm run seeder:run [-- <name>]`. Runs every seeder, or only
// the one named on the command line.
loadEnv();

const env = appEnv();
if (env !== 'local') {
  console.error(
    `Refusing to seed with APP_ENV=${env}; seeders run only in local`,
  );
  process.exit(1);
}

const only = process.argv[2];
const selected = only
  ? seeders.filter((seeder) => seeder.name === only)
  : seeders;
if (only && selected.length === 0) {
  console.error(
    `Unknown seeder "${only}". Available: ${seeders.map((s) => s.name).join(', ') || 'none'}`,
  );
  process.exit(1);
}
if (selected.length === 0) {
  console.log('No seeders registered');
  process.exit(0);
}

const dataSource = new DataSource(databaseOptions());
await dataSource.initialize();
try {
  for (const seeder of selected) {
    const started = Date.now();
    const lines = await dataSource.transaction((manager) =>
      seeder.run(manager),
    );
    console.log(
      `Seeded: ${seeder.name} (${((Date.now() - started) / 1000).toFixed(1)}s)`,
    );
    for (const line of lines) {
      console.log(`  ${line}`);
    }
  }
} finally {
  await dataSource.destroy();
}
