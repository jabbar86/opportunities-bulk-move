import type { EntityManager } from 'typeorm';

// A seeder inserts development data. Each one runs in its own transaction, so
// a failure leaves no partial data behind. It returns summary lines, which the
// runner prints only after the transaction commits.
export interface Seeder {
  name: string;
  run(manager: EntityManager): Promise<string[]>;
}
