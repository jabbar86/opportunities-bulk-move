import { DataSource, EntityManager, QueryFailedError } from 'typeorm';

export const FOREIGN_KEY_VIOLATION = '23503';
export const UNIQUE_VIOLATION = '23505';

export function postgresErrorCode(error: unknown): string | undefined {
  if (!(error instanceof QueryFailedError)) {
    return undefined;
  }
  return (error.driverError as { code?: string }).code;
}

// Runs raw SQL and returns its rows. TypeORM returns [rows, rowCount] for
// UPDATE and DELETE but plain rows for everything else; the structured result
// has the same shape for all of them. Pass a transaction's EntityManager to
// run inside that transaction.
export async function queryRows<T>(
  executor: DataSource | EntityManager,
  sql: string,
  parameters: unknown[] = [],
): Promise<T[]> {
  const ownRunner = executor instanceof DataSource;
  const runner = ownRunner
    ? executor.createQueryRunner()
    : executor.queryRunner;
  if (!runner) {
    throw new Error('queryRows needs a DataSource or a transactional manager');
  }
  try {
    const result = await runner.query(sql, parameters, true);
    return result.records as T[];
  } finally {
    if (ownRunner) {
      await runner.release();
    }
  }
}
