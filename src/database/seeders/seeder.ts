import type { EntityManager } from 'typeorm';

// A seeder inserts development data. Each one runs in its own transaction, so
// a failure leaves no partial data behind.
export interface Seeder {
  name: string;
  run(manager: EntityManager): Promise<void>;
}
