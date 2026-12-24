import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { BulkMoveFilter } from '../src/bulk-moves/interfaces/bulk-move-filter.interface.js';

export interface Tenant {
  workspacesPid: string;
  stagesPids: string[];
  ownersPid: string;
}

// Each test creates its own workspace instead of truncating tables, so test
// files can run in parallel against the same schema without interfering.
export async function createTenant(
  dataSource: DataSource,
  stageCount = 3,
): Promise<Tenant> {
  const [workspace] = await dataSource.query<{ workspaces_pid: string }[]>(
    `INSERT INTO workspaces (name) VALUES ('Test workspace') RETURNING workspaces_pid`,
  );
  const stages = await dataSource.query<{ stages_pid: string }[]>(
    `INSERT INTO stages (workspaces_pid, name, position)
     SELECT $1, 'Stage ' || n, n FROM generate_series(1, $2::int) AS n
     RETURNING stages_pid`,
    [workspace.workspaces_pid, stageCount],
  );
  const [owner] = await dataSource.query<{ owners_pid: string }[]>(
    `INSERT INTO owners (workspaces_pid, name, email)
     VALUES ($1, 'Owner', 'owner@test.local') RETURNING owners_pid`,
    [workspace.workspaces_pid],
  );
  return {
    workspacesPid: workspace.workspaces_pid,
    stagesPids: stages.map((stage) => stage.stages_pid),
    ownersPid: owner.owners_pid,
  };
}

export interface DealColumns {
  status: string;
  currency: string;
  amount_minor: number;
  created_at: string;
}

// Inserts `count` deals into the tenant's stage at index `stage`.
export async function addDeals(
  dataSource: DataSource,
  tenant: Tenant,
  count: number,
  stage: number,
  columns: Partial<DealColumns> = {},
): Promise<void> {
  await dataSource.query(
    `INSERT INTO opportunities
       (workspaces_pid, stages_pid, owners_pid, name, amount_minor, currency, status, created_at)
     SELECT $1, $2, $3, 'Deal ' || n, $5, $6, $7, coalesce($8::timestamptz, now())
     FROM generate_series(1, $4::int) AS n`,
    [
      tenant.workspacesPid,
      tenant.stagesPids[stage],
      tenant.ownersPid,
      count,
      columns.amount_minor ?? 1000,
      columns.currency ?? 'INR',
      columns.status ?? 'open',
      columns.created_at ?? null,
    ],
  );
}

// Inserts a queued bulk job directly, bypassing the API.
export async function queueJob(
  dataSource: DataSource,
  tenant: Tenant,
  filter: BulkMoveFilter,
  targetStage = 1,
): Promise<string> {
  const [row] = await dataSource.query<{ bulk_jobs_pid: string }[]>(
    `INSERT INTO bulk_jobs
       (workspaces_pid, idempotency_key, request_hash, filter, target_stages_pid)
     VALUES ($1, $2, 'test', $3, $4) RETURNING bulk_jobs_pid`,
    [
      tenant.workspacesPid,
      randomUUID(),
      JSON.stringify(filter),
      tenant.stagesPids[targetStage],
    ],
  );
  return row.bulk_jobs_pid;
}
