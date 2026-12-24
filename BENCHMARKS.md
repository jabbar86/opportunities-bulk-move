# Benchmarks

One run of the benchmark against the seeded dataset, with default
settings. Raw output:
[`benchmarks/results-2026-12-24T14-59-08.536Z.json`](benchmarks/results-2026-12-24T14-59-08.536Z.json).
These are single-run numbers on a laptop: treat them as rough, and expect
some run-to-run variance.

## Hardware

| Part     | Value                                                                     |
| -------- | ------------------------------------------------------------------------- |
| Host     | Apple M5, 10 cores, 16 GiB, macOS (Darwin 25.4)                           |
| Postgres | 18.7 in Docker Desktop (Docker 29.4.0), VM with 10 CPUs, 7.8 GiB          |
| App      | Node.js 24.24, API and worker as processes on the host                    |
| Data     | 1 workspace × 500,000 opportunities (12 stages), 5 × 3,000                |
| Settings | `BULK_CHUNK_SIZE=500`, `BULK_CHUNK_PAUSE_MS=200`, `BULK_LEASE_SECONDS=30` |

The app talks to Postgres through Docker's port forwarding, which adds a
little latency to every query compared with a co-located database.

## Results

### Bulk move of 50,000

| Metric                    | Value                                        |
| ------------------------- | -------------------------------------------- |
| Total wall clock          | **28.6 s** (submit to completed)             |
| Sustained throughput      | **1,746 deals/s**                            |
| Of which deliberate pause | about 20 s (200 ms after each of 100 chunks) |
| Outcome                   | 50,000 moved, 0 skipped; all checks passed   |

Measured while the interactive load below was running. The pause is the main
lever: a shorter `BULK_CHUNK_PAUSE_MS` finishes sooner, at the cost of the
interactive latency it protects. It is counted from the end of a chunk's
work, so a slow chunk still gets its full pause. An earlier version counted
it from the start: on the same machine that took 20.9 s, but same-workspace
reads rose from 5.8 to 7.1 ms at p99 (one run each).

### Interactive requests during the bulk run

Eight concurrent clients — four in the large workspace (the one being
bulk-moved), four in a small one — each looping 80% stage listings
(`GET /stages/:pid/opportunities?limit=25`, half of them on the very stage
being emptied) and 20% single moves (`POST /opportunities/:pid/move`).
Baseline is the same load for 20 s with no bulk job.

**Same workspace** (latency in ms):

| Requests         | n      | p50 | p95     | p99      | max   | errors |
| ---------------- | ------ | --- | ------- | -------- | ----- | ------ |
| Reads, baseline  | 22,976 | 1.8 | 3.2     | 5.7      | 51.0  | 0      |
| Reads, during    | 34,022 | 1.8 | **3.0** | **4.9**  | 84.5  | 0      |
| Writes, baseline | 5,742  | 5.4 | 8.7     | 14.7     | 118.3 | 0      |
| Writes, during   | 8,504  | 5.3 | **8.0** | **12.0** | 92.9  | 0      |

**Different workspace** (latency in ms):

| Requests         | n      | p50 | p95     | p99      | max  | errors |
| ---------------- | ------ | --- | ------- | -------- | ---- | ------ |
| Reads, baseline  | 23,023 | 1.8 | 3.2     | 5.8      | 69.0 | 0      |
| Reads, during    | 34,065 | 1.8 | **3.0** | **5.0**  | 78.1 | 0      |
| Writes, baseline | 5,754  | 5.4 | 8.7     | 14.3     | 92.1 | 0      |
| Writes, during   | 8,515  | 5.3 | **8.0** | **12.0** | 88.4 | 0      |

Reading the numbers:

- No measurable slowdown at p95 or p99 in this run. The figures during the
  job are slightly _better_ than the baseline; that is run-to-run noise (the
  baseline runs first, on colder caches), not a benefit of the job.
- The same and the other workspace look alike: on one database the job's
  cost is shared I/O and WAL, not anything specific to the tenant. This is
  the "hole" in the isolation (DESIGN.md): pacing limits the impact, it
  doesn't remove it.
- Writes are slower than reads by design: a move is a transaction with a
  row lock, a stage check, an update and a transition insert.

### Kill and resume

A 50,000-deal job; the worker is killed with `SIGKILL` at 25,000 and a new
worker is started at once. Where the kill lands matters, so both cases are
measured, and whether the lease was held is read back from the database:

| Kill lands…    | Lease held | Resumed after | Kill → completed | Result                      |
| -------------- | ---------- | ------------- | ---------------- | --------------------------- |
| Between chunks | no         | **0.6 s**     | **11.9 s**       | 50,000 moved, checks passed |
| Mid-chunk      | yes        | **30.0 s**    | **41.4 s**       | 50,000 moved, checks passed |

- Between chunks the worker holds no lease (it is released at every
  commit), so the new worker continues immediately.
- Mid-chunk, the open transaction is rolled back (`processed` stayed at
  25,000: nothing of that chunk survived), but the lease keeps the job until
  it expires, so the wait equals `BULK_LEASE_SECONDS`. A shorter lease
  resumes faster but risks a slow chunk being taken over mid-flight; fencing
  makes that safe, just wasteful.
- **Proof of correctness** (`job:verify`, run on every job): every item has
  one outcome; `processed = total = moved + skipped = 50,000`; 50,000
  transitions for 50,000 distinct deals — none lost, none repeated; every
  moved deal is in the target stage.

## Method

`npm run benchmark` (`src/tools/benchmark.ts`) after `npm run seeder:run`.
This run used the already built code and a freshly seeded, separate database:

1. Starts its own API and worker processes (built code) on the host, so it
   can kill the worker at a known point. Any other worker must be stopped.
2. **Baseline:** the interactive load for 20 s with no job.
3. **Bulk:** submits a 50,000-deal move through the API (New Lead → Contacted)
   while the same load runs; wall clock is the job's `finished_at -
created_at` from the database.
4. **Kill and resume, between chunks:** a second job (Qualified → Demo
   Scheduled); waits until 25,000 are processed and no lease is held, kills.
5. **Kill and resume, mid-chunk:** a third job (Discovery Call → Demo Done);
   at 25,000 the benchmark locks one deal of the next chunk, as a manual move
   would, so the worker's chunk blocks while holding the lease; then kills
   the worker and releases the lock. A chunk takes milliseconds, so polling
   to catch one in progress was unreliable.
6. Runs the `job:verify` checks on every job and saves the results as JSON.

The three jobs and the interactive writes use disjoint stages, so the
measured requests never contend with a job's rows. Latency is measured
client-side with `performance.now()` around each `fetch`, including the
local HTTP round trip.

To reproduce:

```sh
npm run db:up && npm run migration:run
npm run seeder:run        # ~20-40 s
npm run benchmark         # ~3 min
```

## Caveats

- One run, one laptop; with other applications open (load average
  about 4 before the run) and an idle development API and worker running
  against another database on the same Postgres server.
- The interactive load is synthetic and closed-loop (each client waits for
  its response), so it measures latency under steady concurrency rather than
  a fixed request rate.
- The API and worker run on the host, not in containers, to control the
  kill precisely.
