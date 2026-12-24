# Design

Bulk stage move for CRM opportunities: move up to 50,000 deals matching a
filter into another stage, in the background, so that the move is idempotent,
resumable, observably progressing, correct under concurrent edits and
well-behaved towards everything else.

**Status.** Each section says what is **implemented** and what is
**designed, not built yet**. This file is updated with every step.

| Area                                                | Status      |
| --------------------------------------------------- | ----------- |
| Schema, migrations, seed data (1 × 500k + 5 small)  | Implemented |
| Part 1 API (workspaces, owners, opportunities)      | Implemented |
| Bulk move submit (idempotent) and progress read     | Implemented |
| Worker: lease, snapshot, chunked moves, pacing      | Designed    |
| Slow / stuck / failed states, kill-and-resume tests | Designed    |
| Benchmarks                                          | Not started |

## Data model in one paragraph

Every table has a time-ordered UUIDv7 primary key (`<table>_pid`) and an
`id` counter that is never referenced. Tenant tables are also unique on
`(workspaces_pid, <table>_pid)`, and every foreign key between tenant data
is composite on that pair, so the database itself refuses a row that points
at another workspace's stage, owner or deal. A job is one `bulk_jobs` row
(all job state, no worker memory) plus one `bulk_job_items` row per matched
deal (the snapshot). Every stage change, manual or bulk, appends a
`stage_transitions_logs` row. Status-like columns are `varchar` validated in
the service, so adding a value needs no migration.

## How the job is chunked, and how the cursor survives a restart

_Designed, not built yet._

1. `POST /bulk-moves` only inserts a `queued` job (about 100 ms).
2. **Snapshot phase.** A worker claims the job and, in one transaction,
   inserts every matching deal into `bulk_job_items` as
   `(seq, opportunities_pid, expected_stage_version)`, numbered `1..total`
   in `opportunities_pid` order, and sets `total`. More than 50,000 matches
   fails the job with a clear `last_error`. A crash mid-snapshot rolls the
   whole transaction back, so the next worker simply rebuilds it.
3. **Move phase.** Each chunk is a `seq` range of `BULK_CHUNK_SIZE` items
   (default 500), handled in **one transaction** that updates the deals,
   inserts their transition logs, records each item's outcome and advances
   `bulk_jobs.cursor_seq`. The deal changes and the cursor commit together or
   not at all, so after a kill the next worker resumes at
   `seq > cursor_seq` with no gap and no double move.

**Indexes that make it cheap.** Chunks read `bulk_job_items` by its primary
key `(bulk_jobs_pid, seq)`, so the 100th chunk costs the same as the first.
Deals are updated by primary key. Building the snapshot uses
`opp_stage_list (workspaces_pid, stages_pid, created_at, …)` or
`opp_owner_filter (workspaces_pid, owners_pid, stages_pid, created_at)`,
depending on the filter; a filter on value or status alone scans the
workspace's rows once, which is acceptable for a one-off background step.

**What "correctly" means after a kill at 30,000 of 50,000:** every snapshot
item ends with exactly one outcome (`moved` or a `skipped_*` reason), every
moved deal has exactly one transition row for this job, and
`moved + skipped = total`. While it is half-applied the user sees
`status = running`, `processed = 30,000`, and those 30,000 deals really are
in the target stage; the rest are untouched.

## Idempotency model

_Implemented._

- **Key.** The client sends an `Idempotency-Key` header (required, up to 255
  characters, e.g. a UUID per logical action) and reuses it on retries. Only
  the client can tell a retry from a new request: when a response is lost,
  a server-generated key would be in exactly the response the client never
  received. A proxy or load balancer that replays the request forwards the
  same header, so infrastructure replays are covered the same way.
- **Where the dedupe state lives.** In Postgres, as the unique index
  `bulk_jobs_idempotency (workspaces_pid, idempotency_key)`. It is on disk
  and WAL-logged, so it survives process restarts and is shared by every API
  instance; nothing is held in memory.
- **What it protects.** The request is fingerprinted as a SHA-256 of the
  normalised filter (fixed field order, one date format) plus the target
  stage, stored as `request_hash`.
  - Same key, same fingerprint → `200` with the original job.
  - Same key, different fingerprint → `409`, rather than silently returning
    a job the client didn't ask for.
  - The key is looked up first, so a retry gets the original answer even if
    the target stage was deleted since. Otherwise the job is inserted with
    `ON CONFLICT DO NOTHING`; if a concurrent request with the same key
    inserted in between, the response comes from that winning job.
- **The test that would fail without it.** It forces that race (the lookup
  misses while the job already exists). With `ON CONFLICT DO NOTHING` it
  returns `200` and the original job; with it removed, it fails with a
  `500`. A plain burst of 10 identical concurrent requests did _not_ catch
  the removal, because most requests find the job in the lookup, so the
  forced-race test is the one that guards the mechanism.
- **Where a retry can still slip through.** A client that generates a new
  key on every retry creates a new job each time; the server cannot tell
  those apart. A retry arriving after old job rows are purged would also
  create a new job. A server-side fallback (dedupe identical requests within
  a short window when the header is missing) was considered and rejected:
  it would merge intentional repeats of the same move.

## Concurrency control on a single opportunity

_Manual moves implemented; the job's side designed._

`opportunities.stage_version` goes up by 1 on every stage change.

- **Manual move** (`POST /opportunities/:pid/move`): one transaction locks the
  row (`SELECT … FOR UPDATE`), moves it, increments `stage_version` and
  inserts the transition. An optional `expectedStageVersion` returns `409`
  if the deal moved since the client read it. Tested: 10 concurrent moves
  always leave versions `1..n` with no gaps, each transition starting where
  the previous ended; of 5 concurrent moves with the same expected version,
  exactly one wins.
- **Bulk job** (designed): compare-and-set, no long-held locks —
  `UPDATE … SET stages_pid = target, stage_version = stage_version + 1 WHERE
opportunities_pid = ? AND stage_version = expected_stage_version`.
- **Collision.** If a user moves a deal after the snapshot, its version no
  longer matches, the update affects 0 rows, and the item is recorded as
  `skipped_conflict`. If the manual move is in flight, the job's update waits
  for its row lock, then re-checks the version and skips. **The manual move
  wins**: it is the more recent and more deliberate decision, and the job
  never overwrites it. A version counter is used rather than checking the
  current stage because a deal moved A → B → A would look untouched.
- **Backstop.** `stage_transitions_logs` is unique on
  `(workspaces_pid, opportunities_pid, stage_version)` and, for job moves,
  on `(bulk_jobs_pid, opportunities_pid)`: a replayed chunk can never record
  a second transition or move a deal twice for the same job.

## Snapshot vs live filter set

_Decided; built in the worker step._

**Snapshot.** The job moves exactly the deals that matched when its snapshot
was built. A deal that starts matching later is not pulled in; one that
stops matching because a user moved it is skipped by the version check.

Why: the user acted on a set they saw; a live set makes `total` drift,
lets progress go backwards, and makes "resume at 30,000" meaningless
because moved deals drop out of the filter and shift every position.

Consequence: the snapshot is taken when the worker starts the job (normally
within seconds of the request), not at the exact moment of the click, and
it costs one `bulk_job_items` row per deal (a few MB per 50k job).

## Isolation

_Partly implemented; the worker step completes it._

- **Between workspaces:** at most one job per workspace is snapshotting or
  running, enforced by the partial unique index
  `one_running_job_per_workspace` (implemented). A busy tenant queues behind
  itself instead of taking more worker capacity.
- **Within a workspace:** short chunk transactions (`BULK_CHUNK_SIZE`, default 500) with a pause between chunks (`BULK_CHUNK_PAUSE_MS`, default 200 ms),
  scheduled through `bulk_jobs.next_run_at` so a paused job holds no
  connection (config implemented; worker designed).
- Pacing is one deployment setting for all workspaces, validated at
  startup. Per-workspace overrides were considered and dropped: isolation
  comes from the per-workspace concurrency cap, not from per-tenant values.
- **The hole:** every workspace still shares one Postgres instance — its
  connection pool, CPU, I/O and WAL. Pacing limits how hard one job pushes,
  but a heavy job still raises everyone's latency somewhat.

## What breaks at 10× (500,000-row move, 20M opportunities)

_Analysis; to be checked against benchmarks._

1. **First to fail: write amplification on `opportunities`.** `stages_pid`
   is in two indexes, so every move rewrites three index entries and cannot
   use Postgres's in-place (HOT) updates, plus a transition row with three
   indexes of its own. A 500k move is millions of index writes: WAL volume,
   replica lag, table bloat. Fix: adaptive pacing driven by replica lag and
   p99 latency, tuned autovacuum on `opportunities`.
2. **Snapshot of 500k rows in one transaction** is a long transaction that
   holds back vacuum. Fix: build it in batches pinned to one point in time.
3. **Unbounded growth** of `stage_transitions_logs` and `bulk_job_items`.
   Fix: monthly partitions; drop items some days after a job finishes.
4. **Filters with no supporting index** scan 20M rows. Fix: add indexes for
   the filters actually used — each one slows every move (item 1).
5. **Partitioning `opportunities` later** needs the partition key in the
   primary key, i.e. `(workspaces_pid, opportunities_pid)`. That pair is
   already unique and every foreign key uses it, so the change is contained.

Measured so far: seeding the 500k workspace takes about 37 s; a page of the
largest stage (110k deals) is served by `opp_stage_list` in under 1 ms.

## What I would do with another week (ranked)

_Preliminary; revisited at the end._

1. Adaptive pacing from measured latency and replica lag instead of a fixed
   pause.
2. Batched snapshot for very large moves.
3. Partitioning for `stage_transitions_logs` and item cleanup.
4. Cancel endpoint for running jobs.
5. Real authentication: workspace from the user's token instead of a header.

## Assumptions

- Tenant scoping via the `X-Workspace-Id` header, as the brief allows;
  workspaces and their pipelines are created through `POST /workspaces`.
- Amounts are integers in minor units with an ISO currency; a value-range
  filter must name its currency.
- Creating an opportunity is not a stage change, so it records no
  transition; moving a deal to the stage it is already in is a no-op.
- The 50,000 limit is checked when the snapshot is built, keeping the submit
  request cheap; a job over the limit fails with a clear error.
