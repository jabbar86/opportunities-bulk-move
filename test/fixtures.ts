import type { DataSource } from 'typeorm';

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
