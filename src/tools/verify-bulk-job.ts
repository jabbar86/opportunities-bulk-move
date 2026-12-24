import 'reflect-metadata';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { loadEnv } from '../config/load-env.js';
import { databaseOptions } from '../database/database.config.js';

// `npm run job:verify -- <bulkJobsPid>`: checks that a finished bulk move is
// correct — the definition used for kill-and-resume — and exits 1 if not:
// every snapshot item has exactly one outcome, the counters agree with the
// items, every moved deal was moved and logged exactly once by this job, and
// each moved deal is in the target stage unless a later move took it on.
loadEnv();

const bulkJobsPid = process.argv[2];
if (!bulkJobsPid || !isUUID(bulkJobsPid)) {
  console.error('Usage: npm run job:verify -- <bulkJobsPid>');
  process.exit(1);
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

const dataSource = new DataSource(databaseOptions());
await dataSource.initialize();
let failures = 0;
try {
  const [exists] = await dataSource.query<unknown[]>(
    `SELECT 1 FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
    [bulkJobsPid],
  );
  if (!exists) {
    console.error(`No bulk job ${bulkJobsPid}`);
    process.exit(1);
  }
  for (const check of CHECKS) {
    const [row] = await dataSource.query<{ ok: boolean; detail: string }[]>(
      check.sql,
      [bulkJobsPid],
    );
    const ok = row?.ok === true;
    failures += ok ? 0 : 1;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${check.name}  (${row?.detail ?? 'no rows'})`,
    );
  }
} finally {
  await dataSource.destroy();
}
process.exit(failures === 0 ? 0 : 1);
