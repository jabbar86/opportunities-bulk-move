# Benchmarks

One run of `npm run benchmark` against the seeded dataset, with default
settings. Raw output:
[`benchmarks/results-2026-12-24T13-15-39.301Z.json`](benchmarks/results-2026-12-24T13-15-39.301Z.json).
These are single-run numbers on a laptop: treat them as rough, and expect
some run-to-run variance.

## Hardware

| Part     | Value                                                                     |
| -------- | ------------------------------------------------------------------------- |
| Host     | Apple M4, 10 cores, 16 GiB, macOS (Darwin 25.5)                           |
| Postgres | 18.7 in Docker Desktop (Docker 20.10.23), VM limited to 4 CPUs, 3.8 GiB   |
| App      | Node.js 24.14, API and worker as processes on the host                    |
| Data     | 1 workspace × 500,000 opportunities (12 stages), 5 × 3,000                |
| Settings | `BULK_CHUNK_SIZE=500`, `BULK_CHUNK_PAUSE_MS=200`, `BULK_LEASE_SECONDS=30` |

The app talks to Postgres through Docker's port forwarding, which adds a
little latency to every query compared with a co-located database.

## Results

### Bulk move of 50,000

| Metric                    | Value                                      |
| ------------------------- | ------------------------------------------ |
| Total wall clock          | **51.9 s** (submit to completed)           |
| Sustained throughput      | **963 deals/s**                            |
| Of which deliberate pause | 20.0 s (100 chunks × 200 ms)               |
| Outcome                   | 50,000 moved, 0 skipped; all checks passed |

Measured while the interactive load below was running. The pause is the
main lever: without interactive load the same move ran at about 2,200
deals/s in an earlier run, and with `BULK_CHUNK_PAUSE_MS=0` it is bounded by
the database work alone, at the cost of the interactive latency it protects.

### Interactive requests during the bulk run

Eight concurrent clients — four in the large workspace (the one being
bulk-moved), four in a small one — each looping 80% stage listings
(`GET /stages/:pid/opportunities?limit=25`, half of them on the very stage
being emptied) and 20% single moves (`POST /opportunities/:pid/move`).
Baseline is the same load for 20 s with no bulk job.

**Same workspace** (latency in ms):

| Requests         | n      | p50  | p95      | p99      | max   | errors |
| ---------------- | ------ | ---- | -------- | -------- | ----- | ------ |
| Reads, baseline  | 4,784  | 6.2  | 16.8     | 26.2     | 152.5 | 0      |
| Reads, during    | 12,331 | 6.3  | **16.9** | **25.8** | 321.4 | 0      |
| Writes, baseline | 1,195  | 32.8 | 56.3     | 93.7     | 316.9 | 0      |
| Writes, during   | 3,081  | 34.5 | **62.3** | **95.4** | 500.6 | 0      |

**Different workspace** (latency in ms):

| Requests         | n      | p50  | p95      | p99      | max   | errors |
| ---------------- | ------ | ---- | -------- | -------- | ----- | ------ |
| Reads, baseline  | 4,781  | 6.2  | 16.5     | 24.9     | 211.3 | 0      |
| Reads, during    | 12,357 | 6.3  | **16.9** | **25.6** | 194.3 | 0      |
| Writes, baseline | 1,195  | 32.9 | 58.7     | 93.0     | 357.8 | 0      |
| Writes, during   | 3,088  | 34.2 | **62.9** | **92.0** | 369.6 | 0      |

Reading the numbers:

- Reads are unaffected at p95/p99. Writes gain about 6 ms at p95 and
  1–2 ms at p99. The worst single write rose from about 320 ms to 500 ms.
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
| Between chunks | no         | **0.8 s**     | **10.9 s**       | 50,000 moved, checks passed |
| Mid-chunk      | yes        | **30.0 s**    | **40.1 s**       | 50,000 moved, checks passed |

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

`npm run benchmark` (`src/tools/benchmark.ts`) after `npm run seeder:run`:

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
npm run benchmark         # ~4 min
```

## Caveats

- One run, one laptop; Postgres in a 4-CPU Docker VM shared with everything
  else on the machine.
- The interactive load is synthetic and closed-loop (each client waits for
  its response), so it measures latency under steady concurrency rather than
  a fixed request rate.
- The API and worker run on the host, not in containers, to control the
  kill precisely.
- Measured just before `WorkspaceGuard` was added, which now does one
  primary-key lookup of the workspace per tenant-scoped request (well under
  a millisecond); the latency figures don't include it.
