import 'reflect-metadata';
import { loadEnv } from '../config/load-env.js';
import { revertLastMigration, runMigrations } from './run-migrations.js';

// Entry point for `npm run migration:run` and `npm run migration:revert`.
loadEnv();

const command = process.argv[2];
const schema = process.env.DB_SCHEMA ?? 'public';

if (command === 'run') {
  const applied = await runMigrations();
  console.log(
    applied.length > 0
      ? `Applied to schema "${schema}": ${applied.join(', ')}`
      : `No pending migrations in schema "${schema}"`,
  );
} else if (command === 'revert') {
  await revertLastMigration();
  console.log(`Reverted the last migration in schema "${schema}"`);
} else {
  console.error('Usage: node dist/database/migrate.js <run|revert>');
  process.exit(1);
}
