import type { DataSource } from 'typeorm';

// What "a finished bulk move is correct" means, used by `npm run job:verify`
// and by the benchmark's kill-and-resume proof: every snapshot item has
// exactly one outcome, the counters agree with the items, every moved deal
// was moved and logged exactly once by this job, and each moved deal is in
// the target stage unless a later move took it on.

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

interface Check {
  name: string;
  sql: string;
}

const CHECKS: Check[] = [
  {
    name: 'job completed',
    sql: `SELECT status = 'completed' AS ok, status AS detail
          FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
  },
  {
    name: 'processed = total = moved + skipped',
    sql: `SELECT cursor_seq = total AND moved_count + skipped_count = total AS ok,
                 format('processed %s, total %s, moved %s, skipped %s',
                        cursor_seq, total, moved_count, skipped_count) AS detail
          FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
  },
  {
    name: 'every item has an outcome; counts match the job',
    sql: `SELECT count(*) FILTER (WHERE i.outcome IS NULL) = 0
                 AND count(*) = j.total
                 AND count(*) FILTER (WHERE i.outcome = 'moved') = j.moved_count AS ok,
                 string_agg(DISTINCT coalesce(i.outcome, 'none'), ', ') AS detail
          FROM bulk_jobs j JOIN bulk_job_items i USING (bulk_jobs_pid)
          WHERE j.bulk_jobs_pid = $1 GROUP BY j.total, j.moved_count`,
  },
  {
    name: 'one transition per moved deal, none repeated',
    sql: `SELECT count(*) = j.moved_count
                 AND count(DISTINCT t.opportunities_pid) = j.moved_count AS ok,
                 format('%s transitions, %s distinct deals, %s moved',
                        count(*), count(DISTINCT t.opportunities_pid), j.moved_count) AS detail
          FROM bulk_jobs j
          LEFT JOIN stage_transitions_logs t ON t.bulk_jobs_pid = j.bulk_jobs_pid
          WHERE j.bulk_jobs_pid = $1 GROUP BY j.moved_count`,
  },
  {
    name: 'moved deals are in the target stage (or moved again since)',
    sql: `SELECT count(*) = 0 AS ok, format('%s misplaced', count(*)) AS detail
          FROM bulk_jobs j
          JOIN bulk_job_items i USING (bulk_jobs_pid)
          JOIN opportunities o
            ON o.workspaces_pid = j.workspaces_pid
           AND o.opportunities_pid = i.opportunities_pid
          JOIN stage_transitions_logs t
            ON t.bulk_jobs_pid = j.bulk_jobs_pid
           AND t.opportunities_pid = i.opportunities_pid
          WHERE j.bulk_jobs_pid = $1 AND i.outcome = 'moved'
            AND o.stages_pid <> j.target_stages_pid
            AND o.stage_version = t.stage_version`,
  },
  {
    name: 'conflicts really were changed by someone else',
    sql: `SELECT count(*) = 0 AS ok, format('%s unexplained', count(*)) AS detail
          FROM bulk_jobs j
          JOIN bulk_job_items i USING (bulk_jobs_pid)
          JOIN opportunities o
            ON o.workspaces_pid = j.workspaces_pid
           AND o.opportunities_pid = i.opportunities_pid
          WHERE j.bulk_jobs_pid = $1 AND i.outcome = 'skipped_conflict'
            AND o.stage_version = i.expected_stage_version`,
  },
];

export async function verifyJob(
  dataSource: DataSource,
  bulkJobsPid: string,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of CHECKS) {
    const [row] = await dataSource.query<{ ok: boolean; detail: string }[]>(
      check.sql,
      [bulkJobsPid],
    );
    results.push({
      name: check.name,
      ok: row?.ok === true,
      detail: row?.detail ?? 'no rows',
    });
  }
  return results;
}
