import { DataSource } from 'typeorm';
import { databaseOptions } from './database.config.js';

async function withDataSource<T>(
  schema: string | undefined,
  work: (dataSource: DataSource) => Promise<T>,
): Promise<T> {
  const dataSource = new DataSource(databaseOptions(schema));
  await dataSource.initialize();
  try {
    return await work(dataSource);
  } finally {
    await dataSource.destroy();
  }
}

// Applies every pending migration, each in its own transaction.
export function runMigrations(schema?: string): Promise<string[]> {
  return withDataSource(schema, async (dataSource) => {
    const applied = await dataSource.runMigrations({ transaction: 'each' });
    return applied.map((migration) => migration.name);
  });
}

// Undoes the most recently applied migration.
export function revertLastMigration(schema?: string): Promise<void> {
  return withDataSource(schema, (dataSource) =>
    dataSource.undoLastMigration({ transaction: 'each' }),
  );
}
