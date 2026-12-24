import type { EntityManager } from 'typeorm';
import { readIntEnv } from '../../config/read-int-env.js';
import type { Seeder } from './seeder.js';

interface StageSeed {
  name: string;
  // Relative share of the workspace's opportunities.
  weight: number;
}

interface WorkspaceSeed {
  name: string;
  slug: string;
  stages: StageSeed[];
  owners: number;
  opportunities: number;
}

// About 18 months of history.
export const HISTORY_DAYS = 548;

// A sales funnel: most deals sit in the early stages.
const LARGE_PIPELINE: StageSeed[] = [
  { name: 'New Lead', weight: 21 },
  { name: 'Contacted', weight: 16 },
  { name: 'Qualified', weight: 13 },
  // The benchmark moves 50,000 deals out of this stage, so its share must stay
  // comfortably above 10% of the default 500,000.
  { name: 'Discovery Call', weight: 11 },
  { name: 'Demo Scheduled', weight: 8 },
  { name: 'Demo Done', weight: 7 },
  { name: 'Proposal Sent', weight: 6 },
  { name: 'Negotiation', weight: 5 },
  { name: 'Contract Sent', weight: 4 },
  { name: 'Verbal Commit', weight: 3 },
  { name: 'Closed Won', weight: 3 },
  { name: 'Closed Lost', weight: 3 },
];

const SMALL_PIPELINE: StageSeed[] = [
  { name: 'New Lead', weight: 30 },
  { name: 'Contacted', weight: 22 },
  { name: 'Qualified', weight: 18 },
  { name: 'Proposal Sent', weight: 14 },
  { name: 'Negotiation', weight: 9 },
  { name: 'Closed Won', weight: 7 },
];

export function workspaceSeeds(): WorkspaceSeed[] {
  const large = readIntEnv('SEED_LARGE_OPPORTUNITIES', 500_000, 1, 5_000_000);
  const small = readIntEnv('SEED_SMALL_OPPORTUNITIES', 3_000, 1, 1_000_000);
  return [
    {
      name: 'Seed: Acme (large)',
      slug: 'acme',
      stages: LARGE_PIPELINE,
      owners: 50,
      opportunities: large,
    },
    ...[1, 2, 3, 4, 5].map((n) => ({
      name: `Seed: Small ${n}`,
      slug: `small${n}`,
      stages: SMALL_PIPELINE,
      owners: 5,
      opportunities: small,
    })),
  ];
}

// Generates every opportunity of one workspace in a single statement.
// - The stage is picked by a random roll against the cumulative stage
//   weights, giving the uneven funnel distribution.
// - The pid is a UUIDv7 shifted to a random moment in the last HISTORY_DAYS,
//   and created_at is that same moment, so pid order follows creation time as
//   it would for real data.
// - Closed Won/Lost deals get the matching status; the rest are mostly open.
const INSERT_OPPORTUNITIES = `
  WITH weighted_stages AS MATERIALIZED (
    SELECT s.stages_pid, s.name,
           sum(w.weight) OVER (ORDER BY s.position) AS upper_bound,
           sum(w.weight) OVER () AS total
    FROM stages s
    JOIN unnest($3::int[]) WITH ORDINALITY AS w(weight, position)
      ON w.position = s.position
    WHERE s.workspaces_pid = $1
  ),
  owner_pids AS MATERIALIZED (
    SELECT array_agg(owners_pid ORDER BY owners_pid) AS pids
    FROM owners WHERE workspaces_pid = $1
  ),
  generated AS (
    SELECT n, random() AS stage_roll,
           uuidv7(-random() * make_interval(days => $4::int)) AS pid
    FROM generate_series(1, $2::int) AS n
  ),
  -- created_at is read back from the pid rather than computed separately,
  -- so the two can't drift apart.
  timed AS (
    SELECT n, stage_roll, pid, uuid_extract_timestamp(pid) AS created_at
    FROM generated
  )
  INSERT INTO opportunities
    (opportunities_pid, workspaces_pid, stages_pid, owners_pid, name,
     amount_minor, currency, status, created_at, updated_at)
  SELECT g.pid, $1, stage.stages_pid,
         o.pids[1 + floor(random() * cardinality(o.pids))::int],
         'Deal ' || g.n,
         (100000 + floor(random() * 9900000))::bigint,
         CASE WHEN random() < 0.8 THEN 'INR'
              WHEN random() < 0.5 THEN 'USD'
              ELSE 'EUR' END,
         CASE stage.name
           WHEN 'Closed Won' THEN 'won'
           WHEN 'Closed Lost' THEN 'lost'
           ELSE CASE WHEN random() < 0.92 THEN 'open' ELSE 'abandoned' END
         END,
         g.created_at, g.created_at
  FROM timed g
  CROSS JOIN owner_pids o
  CROSS JOIN LATERAL (
    SELECT ws.stages_pid, ws.name FROM weighted_stages ws
    WHERE ws.upper_bound > g.stage_roll * ws.total
    ORDER BY ws.upper_bound
    LIMIT 1
  ) stage
  -- Inserting in pid order appends to the primary key and tenant indexes
  -- instead of writing to random pages, which matters at 500k rows.
  ORDER BY g.pid`;

// Removes earlier seed runs by workspace name, leaving any other data alone.
async function deleteSeedWorkspaces(
  manager: EntityManager,
  names: string[],
): Promise<void> {
  const scope = `workspaces_pid IN (SELECT workspaces_pid FROM workspaces WHERE name = ANY($1))`;
  for (const table of [
    'stage_transitions_logs',
    'bulk_jobs', // bulk_job_items follow via ON DELETE CASCADE
    'opportunities',
    'owners',
    'stages',
  ]) {
    await manager.query(`DELETE FROM ${table} WHERE ${scope}`, [names]);
  }
  await manager.query(`DELETE FROM workspaces WHERE name = ANY($1)`, [names]);
}

async function seedWorkspace(
  manager: EntityManager,
  seed: WorkspaceSeed,
): Promise<string> {
  const [{ workspaces_pid: workspacesPid }] = await manager.query<
    { workspaces_pid: string }[]
  >(`INSERT INTO workspaces (name) VALUES ($1) RETURNING workspaces_pid`, [
    seed.name,
  ]);
  await manager.query(
    `INSERT INTO stages (workspaces_pid, name, position)
     SELECT $1, name, position::int
     FROM unnest($2::text[]) WITH ORDINALITY AS s(name, position)`,
    [workspacesPid, seed.stages.map((stage) => stage.name)],
  );
  await manager.query(
    `INSERT INTO owners (workspaces_pid, name, email)
     SELECT $1, 'Owner ' || n, 'owner' || n || '@' || $3 || '.seed'
     FROM generate_series(1, $2::int) AS n`,
    [workspacesPid, seed.owners, seed.slug],
  );
  await manager.query(INSERT_OPPORTUNITIES, [
    workspacesPid,
    seed.opportunities,
    seed.stages.map((stage) => stage.weight),
    HISTORY_DAYS,
  ]);
  return workspacesPid;
}

export const pipelinesSeeder: Seeder = {
  name: 'pipelines',
  async run(manager) {
    const seeds = workspaceSeeds();
    await deleteSeedWorkspaces(
      manager,
      seeds.map((seed) => seed.name),
    );

    const lines: string[] = [];
    for (const seed of seeds) {
      const started = Date.now();
      const workspacesPid = await seedWorkspace(manager, seed);
      lines.push(
        `${seed.name.padEnd(20)} X-Workspace-Id: ${workspacesPid}  ` +
          `${seed.stages.length} stages, ${seed.owners} owners, ` +
          `${seed.opportunities.toLocaleString('en')} opportunities ` +
          `(${((Date.now() - started) / 1000).toFixed(1)}s)`,
      );
    }
    // Fresh planner statistics, so queries and benchmarks run right after
    // seeding get the same plans as after autovacuum catches up.
    await manager.query(`ANALYZE workspaces, stages, owners, opportunities`);
    lines.push(
      'Stage and owner ids: GET /workspaces/<id> and GET /owners with the header above.',
    );
    return lines;
  },
};
