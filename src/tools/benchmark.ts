import 'reflect-metadata';
import { type ChildProcess, execSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource, type QueryRunner } from 'typeorm';
import { appEnv } from '../config/app-env.js';
import { bulkMoveConfig } from '../config/bulk-move.config.js';
import { loadEnv } from '../config/load-env.js';
import { readIntEnv } from '../config/read-int-env.js';
import { databaseOptions } from '../database/database.config.js';
import { verifyJob } from './job-checks.js';

// `npm run benchmark`: measures the numbers BENCHMARKS.md asks for against
// the seeded data (`npm run seeder:run` first). It starts its own API and
// worker processes so it can kill the worker at a known point; stop any
// other worker first, or it would share the jobs.
//
// 1. baseline   interactive load only (no bulk job)
// 2. bulk       the same load while a 50,000-deal bulk move runs
// 3. resume     two more 50,000-deal jobs; SIGKILL the worker halfway —
//               once between chunks, once mid-chunk — start a new one,
//               time to completion, verify every job
loadEnv();
if (appEnv() !== 'local') {
  console.error('The benchmark runs only with APP_ENV=local');
  process.exit(1);
}

const PORT = readIntEnv('BENCH_PORT', 3200, 1024, 65_535);
const CLIENTS = readIntEnv('BENCH_CLIENTS_PER_WORKSPACE', 4, 1, 64);
const BASELINE_SECONDS = readIntEnv('BENCH_BASELINE_SECONDS', 20, 5, 600);
const JOB_SIZE = 50_000;
const API = `http://localhost:${PORT}`;

interface Sample {
  workspace: 'same' | 'other';
  kind: 'read' | 'write';
  ms: number;
  ok: boolean;
}

interface Workspace {
  pid: string;
  stages: string[]; // by position, index 0 = position 1
}

const children: ChildProcess[] = [];

function start(script: string, name: string): ChildProcess {
  const child = spawn('node', [script], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  child.on('exit', (code, signal) => {
    if (code !== 0 && signal !== 'SIGKILL' && signal !== 'SIGTERM') {
      console.error(`${name} exited with ${code ?? signal}`);
    }
  });
  children.push(child);
  return child;
}

async function stopAll(): Promise<void> {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
    }
  }
  await sleep(500);
}

async function waitForApi(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${API}/health`)).ok) return;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error('API did not start');
}

async function workspace(ds: DataSource, name: string): Promise<Workspace> {
  const rows = await ds.query<{ workspaces_pid: string; stages_pid: string }[]>(
    `SELECT w.workspaces_pid, s.stages_pid FROM workspaces w
     JOIN stages s USING (workspaces_pid)
     WHERE w.name = $1 ORDER BY s.position`,
    [name],
  );
  if (rows.length === 0) throw new Error(`Workspace "${name}" not found`);
  return {
    pid: rows[0].workspaces_pid,
    stages: rows.map((row) => row.stages_pid),
  };
}

// The created_at cut-off at which a stage has exactly `count` newer deals.
async function cutoffFor(
  ds: DataSource,
  ws: Workspace,
  stage: number,
  count: number,
): Promise<string> {
  const [row] = await ds.query<{ created_at: Date }[]>(
    `SELECT created_at FROM opportunities
     WHERE workspaces_pid = $1 AND stages_pid = $2
     ORDER BY created_at DESC OFFSET $3 LIMIT 1`,
    [ws.pid, ws.stages[stage], count - 1],
  );
  if (!row) throw new Error(`Stage ${stage + 1} has fewer than ${count} deals`);
  return row.created_at.toISOString();
}

async function samplePids(
  ds: DataSource,
  ws: Workspace,
  stage: number,
  limit: number,
): Promise<string[]> {
  const rows = await ds.query<{ opportunities_pid: string }[]>(
    `SELECT opportunities_pid FROM opportunities
     WHERE workspaces_pid = $1 AND stages_pid = $2 LIMIT $3`,
    [ws.pid, ws.stages[stage], limit],
  );
  return rows.map((row) => row.opportunities_pid);
}

// One interactive client: 80% stage listings, 20% single moves (each deal
// toggles between two stages untouched by the bulk jobs).
async function client(
  label: Sample['workspace'],
  ws: Workspace,
  readStages: number[],
  deals: string[],
  moveBetween: [number, number],
  samples: Sample[],
  stop: { done: boolean },
): Promise<void> {
  const stageOf = new Map(deals.map((pid) => [pid, moveBetween[0]]));
  const headers = {
    'X-Workspace-Id': ws.pid,
    'Content-Type': 'application/json',
  };
  let i = 0;
  while (!stop.done) {
    i++;
    const write = i % 5 === 0 && deals.length > 0;
    const started = performance.now();
    let ok = false;
    try {
      if (write) {
        const pid = deals[i % deals.length];
        const next =
          stageOf.get(pid) === moveBetween[0] ? moveBetween[1] : moveBetween[0];
        const res = await fetch(`${API}/opportunities/${pid}/move`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ toStagesPid: ws.stages[next] }),
        });
        await res.arrayBuffer();
        ok = res.ok;
        if (ok) stageOf.set(pid, next);
      } else {
        const stage = readStages[i % readStages.length];
        const res = await fetch(
          `${API}/stages/${ws.stages[stage]}/opportunities?limit=25`,
          { headers },
        );
        await res.arrayBuffer();
        ok = res.ok;
      }
    } catch {
      ok = false;
    }
    samples.push({
      workspace: label,
      kind: write ? 'write' : 'read',
      ms: performance.now() - started,
      ok,
    });
  }
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

function stats(samples: Sample[]) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    requests: samples.length,
    errors: samples.filter((s) => !s.ok).length,
    p50: round(percentile(ms, 0.5)),
    p95: round(percentile(ms, 0.95)),
    p99: round(percentile(ms, 0.99)),
    max: round(ms.at(-1) ?? NaN),
  };
}

// Reads (stage listings) and writes (single moves) are reported separately:
// mixed together, the percentiles would describe neither.
function summarize(samples: Sample[], workspace: Sample['workspace']) {
  const mine = samples.filter((s) => s.workspace === workspace);
  return {
    reads: stats(mine.filter((s) => s.kind === 'read')),
    writes: stats(mine.filter((s) => s.kind === 'write')),
  };
}

async function submit(
  ws: Workspace,
  filter: Record<string, unknown>,
  target: number,
): Promise<string> {
  const res = await fetch(`${API}/bulk-moves`, {
    method: 'POST',
    headers: {
      'X-Workspace-Id': ws.pid,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ filter, targetStagesPid: ws.stages[target] }),
  });
  if (res.status !== 202) throw new Error(`submit failed: ${res.status}`);
  return ((await res.json()) as { bulkJobsPid: string }).bulkJobsPid;
}

interface JobRow {
  status: string;
  total: number | null;
  processed: number;
  moved: number;
  skipped: number;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  leased: boolean;
}

async function job(ds: DataSource, pid: string): Promise<JobRow> {
  const [row] = await ds.query<JobRow[]>(
    `SELECT status, total, cursor_seq AS processed, moved_count AS moved,
            skipped_count AS skipped, created_at, started_at, finished_at,
            coalesce(lease_expires_at > now(), false) AS leased
     FROM bulk_jobs WHERE bulk_jobs_pid = $1`,
    [pid],
  );
  return row;
}

async function waitFor(
  ds: DataSource,
  pid: string,
  done: (row: JobRow) => boolean,
  pollMs = 50,
  timeoutSeconds = 900,
): Promise<JobRow> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    const row = await job(ds, pid);
    if (row.status === 'failed') throw new Error(`job ${pid} failed`);
    if (done(row)) return row;
    if (Date.now() > deadline) throw new Error(`job ${pid} timed out`);
    if (pollMs > 0) await sleep(pollMs);
  }
}

function hardware() {
  let docker = 'unknown';
  try {
    docker = execSync(
      "docker info --format '{{.NCPU}} CPUs, {{.MemTotal}} bytes memory, {{.ServerVersion}}'",
      { encoding: 'utf8' },
    ).trim();
  } catch {
    // docker CLI not available
  }
  return {
    host: `${os.cpus()[0]?.model ?? 'unknown'} × ${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GiB, ${os.platform()} ${os.release()}`,
    node: process.version,
    docker,
  };
}

const ds = new DataSource(databaseOptions());
await ds.initialize();
try {
  const large = await workspace(ds, 'Seed: Acme (large)');
  const small = await workspace(ds, 'Seed: Small 1');
  const [{ count }] = await ds.query<{ count: number }[]>(
    `SELECT count(*)::int AS count FROM opportunities WHERE workspaces_pid = $1`,
    [large.pid],
  );
  if (count < 400_000 || large.stages.length < 12) {
    throw new Error(
      'Run `npm run seeder:run` first (needs the 500k workspace)',
    );
  }

  // Three 50,000-deal jobs, chosen so no job reads a stage another writes:
  //   A  New Lead → Contacted              (phase 2, under load)
  //   B  Qualified → Demo Scheduled        (phase 3, kill between chunks)
  //   C  Discovery Call → Demo Done        (phase 3, kill mid-chunk)
  // Interactive writes toggle deals between Negotiation and Contract Sent,
  // which no job touches, so the measured requests don't collide with jobs.
  const filterA = {
    stagesPid: large.stages[0],
    createdFrom: await cutoffFor(ds, large, 0, JOB_SIZE),
  };
  const filterB = {
    stagesPid: large.stages[2],
    createdFrom: await cutoffFor(ds, large, 2, JOB_SIZE),
  };
  const filterC = {
    stagesPid: large.stages[3],
    createdFrom: await cutoffFor(ds, large, 3, JOB_SIZE),
  };
  const largeDeals = await samplePids(ds, large, 7, CLIENTS * 50);
  const smallDeals = await samplePids(ds, small, 3, CLIENTS * 20);
  const config = bulkMoveConfig();

  start('dist/main.js', 'api');
  await waitForApi();
  let worker = start('dist/worker.js', 'worker');
  await sleep(1000);

  const runLoad = (samples: Sample[], stop: { done: boolean }) =>
    Array.from({ length: CLIENTS }, (_, n) => [
      client(
        'same',
        large,
        [0, 6], // the bulk-moved stage and an untouched one
        largeDeals.filter((_, i) => i % CLIENTS === n),
        [7, 8],
        samples,
        stop,
      ),
      client(
        'other',
        small,
        [0, 1],
        smallDeals.filter((_, i) => i % CLIENTS === n),
        [3, 4],
        samples,
        stop,
      ),
    ]).flat();

  // 1. Baseline.
  console.log(`Baseline: ${BASELINE_SECONDS}s of interactive load…`);
  const baseline: Sample[] = [];
  const stopBaseline = { done: false };
  const baselineClients = runLoad(baseline, stopBaseline);
  await sleep(BASELINE_SECONDS * 1000);
  stopBaseline.done = true;
  await Promise.all(baselineClients);

  // 2. Bulk move under interactive load.
  console.log('Bulk: 50,000-deal move under interactive load…');
  const during: Sample[] = [];
  const stopDuring = { done: false };
  const duringClients = runLoad(during, stopDuring);
  const jobA = await submit(large, filterA, 1);
  const doneA = await waitFor(ds, jobA, (row) => row.status === 'completed');
  stopDuring.done = true;
  await Promise.all(duringClients);
  const wallA =
    (doneA.finished_at!.getTime() - doneA.created_at.getTime()) / 1000;
  const workA =
    (doneA.finished_at!.getTime() - doneA.started_at!.getTime()) / 1000;

  // 3. Kill and resume, twice. Where the kill lands matters:
  //  - between chunks the worker holds no lease (it is released at each
  //    commit), so a new worker can continue at once;
  //  - mid-chunk the open transaction is rolled back, but the lease stays
  //    until it expires (BULK_LEASE_SECONDS), so the job waits that long.
  // Whether the lease was really held at the kill is read back from the
  // database, not assumed.
  const killAndResume = async (
    label: string,
    filter: Record<string, unknown>,
    target: number,
    midChunk: boolean,
  ) => {
    console.log(`Resume (${label}): kill -9 the worker at 25,000 of 50,000…`);
    const pid = await submit(large, filter, target);
    let half = await waitFor(
      ds,
      pid,
      (row) => row.processed >= JOB_SIZE / 2 && !row.leased,
    );

    // A chunk lasts milliseconds, so instead of trying to catch one in
    // progress, hold a lock on a deal in the next chunk (as a manual move
    // would): the worker's chunk then blocks while holding the lease.
    let blocker: QueryRunner | undefined;
    if (midChunk) {
      for (;;) {
        const [next] = await ds.query<{ opportunities_pid: string }[]>(
          `SELECT opportunities_pid FROM bulk_job_items
           WHERE bulk_jobs_pid = $1 AND seq = $2`,
          [pid, half.processed + 1],
        );
        blocker = ds.createQueryRunner();
        await blocker.connect();
        await blocker.startTransaction();
        await blocker.query(
          `SELECT 1 FROM opportunities WHERE opportunities_pid = $1 FOR UPDATE`,
          [next.opportunities_pid],
        );
        const now = await job(ds, pid);
        if (now.processed === half.processed) break;
        // That chunk committed before the lock landed; aim at the next one.
        await blocker.rollbackTransaction();
        await blocker.release();
        half = now;
      }
      await waitFor(ds, pid, (row) => row.leased);
    }

    worker.kill('SIGKILL');
    const killedAt = Date.now();
    if (blocker) {
      await blocker.rollbackTransaction();
      await blocker.release();
    }
    await sleep(200);
    const atKill = await job(ds, pid);
    worker = start('dist/worker.js', 'worker');
    await waitFor(ds, pid, (row) => row.processed > atKill.processed);
    const resumedAt = Date.now();
    const done = await waitFor(ds, pid, (row) => row.status === 'completed');
    const finishedAt = Date.now();
    return {
      jobPid: pid,
      leaseHeldAfterKill: atKill.leased,
      processedAtKill: atKill.processed,
      secondsUntilResumed: Math.round((resumedAt - killedAt) / 100) / 10,
      secondsKillToComplete: Math.round((finishedAt - killedAt) / 100) / 10,
      total: done.total,
      moved: done.moved,
      skipped: done.skipped,
      verification: await verifyJob(ds, pid),
    };
  };
  const betweenChunks = await killAndResume(
    'between chunks',
    filterB,
    4,
    false,
  );
  const midChunk = await killAndResume('mid-chunk', filterC, 5, true);

  const verifyA = await verifyJob(ds, jobA);

  const results = {
    measuredAt: new Date().toISOString(),
    hardware: hardware(),
    config: {
      chunkSize: config.chunkSize,
      chunkPauseMs: config.chunkPauseMs,
      leaseSeconds: config.leaseSeconds,
      clientsPerWorkspace: CLIENTS,
      baselineSeconds: BASELINE_SECONDS,
    },
    bulk: {
      jobPid: jobA,
      total: doneA.total,
      moved: doneA.moved,
      skipped: doneA.skipped,
      wallClockSeconds: Math.round(wallA * 10) / 10,
      workerSeconds: Math.round(workA * 10) / 10,
      dealsPerSecond: Math.round((doneA.total ?? 0) / wallA),
      pauseSecondsIncluded:
        Math.ceil((doneA.total ?? 0) / config.chunkSize) *
        (config.chunkPauseMs / 1000),
    },
    interactive: {
      baseline: {
        same: summarize(baseline, 'same'),
        other: summarize(baseline, 'other'),
      },
      duringBulk: {
        same: summarize(during, 'same'),
        other: summarize(during, 'other'),
      },
    },
    resume: { betweenChunks, midChunk },
    verification: {
      bulk: verifyA,
      allPassed: [
        ...verifyA,
        ...betweenChunks.verification,
        ...midChunk.verification,
      ].every((check) => check.ok),
    },
  };

  mkdirSync('benchmarks', { recursive: true });
  const file = `benchmarks/results-${results.measuredAt.replaceAll(':', '-')}.json`;
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(results, null, 2));
  console.log(`\nSaved to ${file}`);
} finally {
  await stopAll();
  await ds.destroy();
}
