import { DataSource } from 'typeorm';
import { databaseOptions } from '../src/database/database.config.js';
import {
  HISTORY_DAYS,
  pipelinesSeeder,
} from '../src/database/seeders/pipelines.seeder.js';
import { createTenant } from './fixtures.js';

describe('pipelines seeder (e2e)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    vi.stubEnv('SEED_LARGE_OPPORTUNITIES', '3000');
    vi.stubEnv('SEED_SMALL_OPPORTUNITIES', '200');
    dataSource = new DataSource(databaseOptions());
    await dataSource.initialize();
    await dataSource.transaction((manager) => pipelinesSeeder.run(manager));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await dataSource.destroy();
  });

  function seedCounts() {
    return dataSource.query<
      { name: string; stages: number; owners: number; opportunities: number }[]
    >(
      `SELECT w.name,
              (SELECT count(*)::int FROM stages s WHERE s.workspaces_pid = w.workspaces_pid) AS stages,
              (SELECT count(*)::int FROM owners o WHERE o.workspaces_pid = w.workspaces_pid) AS owners,
              (SELECT count(*)::int FROM opportunities o WHERE o.workspaces_pid = w.workspaces_pid) AS opportunities
       FROM workspaces w WHERE w.name LIKE 'Seed: %' ORDER BY w.name`,
    );
  }

  it('creates one large and five small workspaces', async () => {
    expect(await seedCounts()).toEqual([
      {
        name: 'Seed: Acme (large)',
        stages: 12,
        owners: 50,
        opportunities: 3000,
      },
      ...[1, 2, 3, 4, 5].map((n) => ({
        name: `Seed: Small ${n}`,
        stages: 6,
        owners: 5,
        opportunities: 200,
      })),
    ]);
  });

  it('spreads the large workspace unevenly across its stages, early stages fullest', async () => {
    const perStage = await dataSource.query<
      { position: number; deals: number }[]
    >(
      `SELECT s.position, count(o.*)::int AS deals
       FROM stages s
       JOIN workspaces w ON w.workspaces_pid = s.workspaces_pid
       LEFT JOIN opportunities o ON o.stages_pid = s.stages_pid
       WHERE w.name = 'Seed: Acme (large)'
       GROUP BY s.position ORDER BY s.position`,
    );
    const deals = perStage.map((stage) => stage.deals);

    expect(deals).toHaveLength(12);
    expect(deals.every((count) => count > 0)).toBe(true);
    // Weights are 22% for New Lead and 3% for the last stages.
    expect(deals[0]).toBeGreaterThan(deals[11] * 3);
  });

  it('spreads created_at over about 18 months, with pids that match it', async () => {
    const [row] = await dataSource.query<
      { oldest_days: number; newest_days: number; mismatched: number }[]
    >(
      `SELECT extract(epoch FROM now() - min(o.created_at)) / 86400 AS oldest_days,
              extract(epoch FROM now() - max(o.created_at)) / 86400 AS newest_days,
              count(*) FILTER (
                WHERE abs(extract(epoch FROM uuid_extract_timestamp(o.opportunities_pid) - o.created_at)) > 0.001
              )::int AS mismatched
       FROM opportunities o JOIN workspaces w USING (workspaces_pid)
       WHERE w.name LIKE 'Seed: %'`,
    );

    expect(Number(row.oldest_days)).toBeLessThanOrEqual(HISTORY_DAYS);
    expect(Number(row.oldest_days)).toBeGreaterThan(HISTORY_DAYS - 30);
    expect(Number(row.newest_days)).toBeLessThan(30);
    expect(row.mismatched).toBe(0);
  });

  it('gives closed deals the matching status', async () => {
    const wrong = await dataSource.query<{ count: number }[]>(
      // Only the seeded workspaces: other test files share this schema.
      `SELECT count(*)::int AS count
       FROM opportunities o
       JOIN stages s USING (stages_pid)
       JOIN workspaces w ON w.workspaces_pid = o.workspaces_pid
       WHERE w.name LIKE 'Seed: %'
         AND ((s.name = 'Closed Won' AND o.status <> 'won')
           OR (s.name = 'Closed Lost' AND o.status <> 'lost')
           OR (s.name NOT IN ('Closed Won', 'Closed Lost') AND o.status NOT IN ('open', 'abandoned')))`,
    );

    expect(wrong[0].count).toBe(0);
  });

  it('replaces its own workspaces when run again and leaves other data alone', async () => {
    const other = await createTenant(dataSource);

    await dataSource.transaction((manager) => pipelinesSeeder.run(manager));

    expect((await seedCounts()).map((row) => row.opportunities)).toEqual([
      3000, 200, 200, 200, 200, 200,
    ]);
    const [kept] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM workspaces WHERE workspaces_pid = $1`,
      [other.workspacesPid],
    );
    expect(kept.count).toBe(1);
  });
});
