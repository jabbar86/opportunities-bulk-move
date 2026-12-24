import { pipelinesSeeder } from './pipelines.seeder.js';
import type { Seeder } from './seeder.js';

// Run in this order by `npm run seeder:run`.
export const seeders: Seeder[] = [pipelinesSeeder];
