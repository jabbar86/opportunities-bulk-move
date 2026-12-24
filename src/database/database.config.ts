import type { DataSourceOptions } from 'typeorm';
import { entities } from './entities/index.js';
import { migrations } from './migrations/index.js';

// Defaults match docker-compose.yml, so the app also runs without a .env file.
export function databaseOptions(
  schema = process.env.DB_SCHEMA ?? 'public',
): DataSourceOptions {
  return {
    type: 'postgres',
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5433),
    username: process.env.DB_USERNAME ?? 'app',
    password: process.env.DB_PASSWORD ?? 'app',
    database: process.env.DB_DATABASE ?? 'opportunities',
    schema,
    entities,
    migrations,
    // The schema is owned by the hand-written migrations, never by entity sync.
    synchronize: false,
    migrationsRun: false,
    extra: {
      max: Number(process.env.DB_POOL_SIZE ?? 10),
      // Raw SQL uses unqualified table names, so they must resolve to the
      // same schema as the entities.
      options: `-c search_path=${schema}`,
    },
  };
}
