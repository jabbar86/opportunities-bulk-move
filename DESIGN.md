# Design

A bulk stage move for CRM opportunities: up to 50,000 deals matching a filter
move to another stage in the background — idempotent, resumable, observably
progressing, correct under concurrent edits, and polite to everything else.
Measured numbers are in [BENCHMARKS.md](BENCHMARKS.md).

**Data model.** Every table has a time-ordered UUIDv7 key (`<table>_pid`).
Tenant tables are also unique on `(workspaces_pid, <table>_pid)`, and every
foreign key between tenant data is composite on that pair, so the database
itself rejects a row pointing at another workspace's data. A job is one
`bulk_jobs` row holding all its state, plus one `bulk_job_items` row per
matched deal. Every stage change, manual or bulk, appends a
`stage_transitions_logs` row.

## How the job is chunked, and how the cursor survives a restart

The job table is the queue (no Redis or broker), so job state commits in the
same transactions as the moves. A worker process loops: claim a due job,
advance it **one unit**, release it.

- **Claim:** one `UPDATE … WHERE pid = (SELECT … ORDER BY next_run_at LIMIT 1
FOR UPDATE SKIP LOCKED)`. It bumps `lease_epoch` (a fencing token) and
  leases the job for `BULK_LEASE_SECONDS` (30). Every later write requires
  the epoch to still match, so a stalled worker that was taken over can
  write nothing.
- **Snapshot (first unit):** one transaction inserts every matching deal into
  `bulk_job_items` as `(seq, opportunities_pid, expected_stage_version)`,
  `seq = 1..total` in pid order, leaving out deals already in the target.
  Over 50,000 matches fails the job with a clear error.
- **Chunks (every later unit):** `BULK_CHUNK_SIZE` (500) items with
  `seq > cursor_seq`, in **one transaction**: compare-and-set the deals, log
  their transitions, record each item's outcome, advance `cursor_seq` and the
  counts. The moves and the cursor commit together or not at all, so the next
  worker resumes exactly at `cursor_seq`.

**Why `seq` and not `opportunities_pid` as the cursor?** Keyset on the pid
would be equally correct and save a column. We chose `seq` because each chunk
is a fixed primary key range and the cursor is also the processed count. The
cost is numbering the rows once, at snapshot time.

**Indexes.** Chunks read `bulk_job_items` by its primary key
`(bulk_jobs_pid, seq)`, so every chunk costs the same; deals are updated by
primary key. The snapshot uses `opp_stage_list (workspaces_pid, stages_pid,
created_at, pid)` or `opp_owner_filter`; a value- or status-only filter scans
the workspace once, acceptable for a background step. A 49,900-deal snapshot
takes about 1 s on the seeded data.

**"Correctly" after a kill at 30,000 of 50,000** means every item ends with
exactly one outcome, `processed = total = moved + skipped`, and each moved
deal has exactly one transition from the job. Meanwhile the user sees
`processed: 30000` and those deals really are moved; the rest are untouched.
`npm run job:verify` checks exactly this. Tested in-process (chunk 2 crashed
after its deals were updated: only chunk 1 survives, the resumed run moves
every deal once) and with `kill -9` of the real worker (BENCHMARKS.md).

## Idempotency model

- **Key:** a client-generated `Idempotency-Key` header, required. Only the
  client can tell a retry from a new request — a server-generated key would
  sit in the very response that got lost — and proxies replaying a request
  forward the header. The client keeps it only until it gets an answer (in
  memory across retries, or derived from an id it already has).
- **Where it lives:** the unique index `(workspaces_pid, idempotency_key)` on
  `bulk_jobs` — on disk and WAL-logged, so it survives restarts and is shared
  by every API instance.
- **What it protects:** the request is fingerprinted (SHA-256 of the
  normalised filter and target). Same key and fingerprint → `200` with the
  original job; same key, different request → `409`. The key is looked up
  first, then the job is inserted with `ON CONFLICT DO NOTHING`, so a
  concurrent duplicate is answered from the winner.
- **Test that fails without it:** one test forces that race (lookup misses,
  job already exists); removing `ON CONFLICT DO NOTHING` turns its `200` into
  a `500`. A burst of 10 concurrent identical requests did _not_ catch the
  removal, which is why the forced-race test exists.
- **Where a retry still slips through:** a client sending a new key per
  retry, or a retry after old jobs are purged. The duplicate is nearly
  harmless — its snapshot excludes deals already in the target, so it moves
  nothing. Deduping keyless requests by content was rejected: it would merge
  deliberate repeats.

## Concurrency control on a single opportunity

`opportunities.stage_version` increments on every stage change.

- **Manual move:** one transaction locks the row (`FOR UPDATE`), moves it,
  bumps the version and logs the transition; an optional
  `expectedStageVersion` returns `409` if stale.
- **Bulk job:** compare-and-set, no held locks —
  `… WHERE pid = ? AND stage_version = expected_stage_version`.
- **Collision: the manual move wins.** A deal changed after the snapshot no
  longer matches, so it is skipped and recorded as `skipped_conflict`. If the
  manual move is in flight, the job's update waits on its row lock, then
  re-checks and skips. The user acted later and deliberately; the job never
  overwrites that. A version, not the current stage, is compared because
  A → B → A would look untouched.
- **Tests that fail without it:** a deal changed after the snapshot, and a
  manual move holding the lock while the chunk runs (observed blocking).
  Removing the version condition makes both fail. On the seeded data, a deal
  moved through the API during a 49,900-deal job kept its manual stage.
- **Backstop:** transition logs are unique per `(deal, stage_version)` and
  per `(job, deal)`, so a replayed chunk can never log or move twice.

## Snapshot vs live filter set

**Snapshot.** The job moves the deals that matched when its snapshot was
built, in one statement (one consistent view). Deals that start matching
later are not pulled in; deals a user moved away are skipped by the version
check. A live set would let `total` drift and progress go backwards, and
"resume at 30,000" would mean nothing, since moved deals drop out of the
filter and shift every position. Consequences: the snapshot is taken when a
worker starts the job (normally within a second of the request), not at the
click, and costs one item row per deal.

## Progress: slow, stuck, failed

`GET /bulk-moves/:pid` reads only committed columns, so it is true after any
restart. Besides counts, `percent`, rate and ETA, it derives `state`:
`running` (a chunk committed in the last 10 s), `slow` (older than that),
`retrying` (an attempt failed, retry scheduled with backoff), `stuck` (no
commit for 60 s and no retry pending — longer than the lease, so it means no
worker took over), `waiting` (behind another job in the workspace),
`completed`, `failed` (with the reason). Observed after a real `kill -9`:
`running` → `slow` → `stuck` → `completed` once a worker returned.

## Isolation, and the hole it leaves

- **Between workspaces:** at most one job per workspace is active — the
  claim skips a queued job whose workspace is busy, and the partial unique
  index `one_running_job_per_workspace` rejects a racing second claim. A
  heavy tenant queues behind itself instead of taking more capacity.
- **Within a workspace:** short chunk transactions with a pause between
  chunks (`BULK_CHUNK_PAUSE_MS`, 200 ms) held in `next_run_at`, so a paused
  job holds no connection or lock and other jobs interleave. The pause counts
  from the end of a chunk's work, so a slow chunk can't use it up.
- **Measured** (BENCHMARKS.md): during a 50,000-deal move, reads in the same
  workspace were at p95 3.0 ms / p99 4.9 ms (3.2 / 5.7 without the job) and
  writes at 8.0 / 12.0 ms (8.7 / 14.7). The other workspace looked the same.
- **The hole:** all workspaces share one Postgres — CPU, I/O, WAL, connection
  pool. Pacing bounds one job's pressure; it does not remove it, and nothing
  limits the total across many workspaces' jobs except the worker count.

## What breaks at 10× (500,000-row move, 20M opportunities)

1. **First: write amplification on `opportunities`.** `stages_pid` sits in two
   indexes, so each move rewrites three index entries (no HOT update) plus a
   three-index transition row. Half a million moves means millions of index
   writes: WAL, replica lag, bloat. Fix: pace adaptively on replica lag and
   p99, tune autovacuum for the table.
2. **The 500k snapshot in one transaction** holds back vacuum. Fix: build it
   in batches pinned to one snapshot (`pg_export_snapshot`).
3. **Unbounded growth** of transition logs and job items. Fix: monthly
   partitions; drop items after a retention period.
4. **Unindexed filters** scan 20M rows. Fix: index the filters people use —
   each index slows every move (item 1).
5. **Partitioning `opportunities`** needs `(workspaces_pid,
opportunities_pid)` as its key; that pair is already unique and used by
   every foreign key, so the change is contained.

## What I would do with another week (ranked)

1. **Adaptive pacing** from measured p99 and replica lag instead of a fixed
   pause.
2. **Lease heartbeat** with a shorter lease, so a worker killed mid-chunk is
   replaced in seconds rather than after the full 30 s lease.
3. **Batched snapshot** for very large moves.
4. **Partitioning and retention** for transition logs and job items.
5. **Cancel endpoint** for running jobs.
6. **Real authentication:** workspace from the user's token, not a header.

## Assumptions

- Tenant scoping by `X-Workspace-Id`, as the brief allows (unknown or deleted
  workspace → `404`; no authentication); workspaces and
  pipelines are created through `POST /workspaces`.
- Amounts are integers in minor units with an ISO currency; a value-range
  filter must name its currency.
- Creating a deal is not a stage change (no transition); moving a deal to
  its current stage is a no-op.
- Stage and status are independent. A move changes only the stage. Deals of
  any status can be moved, and moving to Closed Won does not mark a deal
  `won`. Callers narrow by status with the filter.
- The 50,000 limit is checked when the snapshot is built, keeping the submit
  request cheap (about 100 ms).
