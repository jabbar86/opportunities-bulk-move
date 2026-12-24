# Design

Bulk stage move for CRM opportunities: move up to 50,000 deals matching a
filter into another stage, in the background, so that the move is idempotent,
resumable, observably progressing, correct under concurrent edits and
well-behaved towards everything else.

**Status.** Each section says what is **implemented** and what is
**designed, not built yet**. This file is updated with every step.

| Area                                               | Status      |
| -------------------------------------------------- | ----------- |
| Schema, migrations, seed data (1 × 500k + 5 small) | Implemented |
| Part 1 API (workspaces, owners, opportunities)     | Implemented |
| Bulk move submit (idempotent) and progress read    | Implemented |
| Worker process: claim, lease, fencing, snapshot    | Implemented |
| Worker: chunked moves, pacing                      | Implemented |
| Crash-and-resume tests (in-process)                | Implemented |
| Slow / stuck / failed in the progress endpoint     | Implemented |
| Kill the worker process mid-job and resume         | Implemented |
| Benchmarks                                         | Not started |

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

_Implemented._

The job table is the queue: no Redis or broker, so job state and progress
commit in the same transactions as the moves. A separate worker process
(`npm run start:worker`) repeatedly claims a due job, advances it **one
unit** (the snapshot, or one chunk) and releases it, so every transaction is
short and any worker can continue where another stopped.

- **Claim.** One `UPDATE … WHERE pid = (SELECT … ORDER BY next_run_at
LIMIT 1 FOR UPDATE SKIP LOCKED)`, served by the `claimable_jobs` index.
  It increments `lease_epoch` (the fencing token) and sets
  `lease_expires_at` (`BULK_LEASE_SECONDS`, default 30). Workers never wait
  on each other.
- **Fencing.** Every write the worker makes requires `lease_epoch` to still
  match. A worker that stalls past its lease and is taken over can no
  longer write anything (tested; removing the check makes the test fail).
- **Failures.** A permanent problem (too many matches, target stage
  deleted) fails the job at once. Anything else is retried with backoff
  (1 s, 2 s, 4 s … capped at 60 s via `next_run_at`) and fails the job after
  `BULK_MAX_ATTEMPTS` (default 5) in a row; a success resets the count.
- **Shutdown.** SIGTERM finishes the current unit, then exits. After a hard
  kill the lease simply expires and another worker resumes the job.

1. `POST /bulk-moves` only inserts a `queued` job (about 100 ms).
2. **Snapshot phase** (implemented). The claim moves the job to
   `snapshotting`; then one transaction locks the job row (checking the
   epoch), checks the target stage still exists, and inserts every matching
   deal into `bulk_job_items` as `(seq, opportunities_pid,
expected_stage_version)`, numbered `1..total` in pid order. Deals already
   in the target stage are left out. More than 50,000 matches fails the job
   with a clear `last_error`; zero matches completes it at once. A crash
   mid-snapshot rolls everything back (tested with a failure injected after
   the items were inserted), so the retry rebuilds it from scratch.
   Measured on the seeded 500k workspace: **49,900 items in 1.5 s**.
3. **Move phase** (implemented). Each chunk is a `seq` range of
   `BULK_CHUNK_SIZE` items (default 500), handled in **one transaction**:
   lock the job row (epoch check), then one statement that compare-and-sets
   the deals, inserts their transition logs (`RETURNING old.stages_pid`
   gives the from-stage), records each item's outcome, and finally advances
   `cursor_seq` and the counts. The deal changes and the cursor commit
   together or not at all, so after a kill the next worker resumes at
   `seq > cursor_seq` with no gap and no double move. Tested by crashing
   chunk 2 after its deals were updated: only chunk 1 remains applied, and
   the resumed run moves all 25 deals exactly once (25 transitions, 25
   distinct deals). Also done for real: `kill -9` of the worker process at
   25,000 of 49,900 on the seeded data; a new worker resumed at 25,000 once
   the lease expired and finished the other 24,900 in 10.8 s, and
   `npm run job:verify` confirmed 49,900 moves, 49,900 distinct deals, no
   repeats. If the target stage is deleted mid-job, the rest of the
   snapshot is recorded as `skipped_target_deleted`.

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
- **What the client has to keep.** Only the key, and only until it gets a
  definite answer, usually seconds: a UI generates it when the user confirms
  the move and holds it in memory across automatic retries; a backend caller
  derives it from an id it already has (e.g. its own action or outbox row).
  A retry with the same key also returns the job id, so the client never has
  to store that separately.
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
  create a new job. Such a duplicate is close to harmless: its snapshot
  leaves out deals already in the target stage, so after the first job it
  matches nothing and moves nothing (unless users moved deals back in
  between). A server-side fallback (dedupe identical requests within
  a short window when the header is missing) was considered and rejected:
  it would merge intentional repeats of the same move.

## Concurrency control on a single opportunity

_Implemented._

`opportunities.stage_version` goes up by 1 on every stage change.

- **Manual move** (`POST /opportunities/:pid/move`): one transaction locks the
  row (`SELECT … FOR UPDATE`), moves it, increments `stage_version` and
  inserts the transition. An optional `expectedStageVersion` returns `409`
  if the deal moved since the client read it. Tested: 10 concurrent moves
  always leave versions `1..n` with no gaps, each transition starting where
  the previous ended; of 5 concurrent moves with the same expected version,
  exactly one wins.
- **Bulk job:** compare-and-set, no long-held locks —
  `UPDATE … SET stages_pid = target, stage_version = stage_version + 1 WHERE
opportunities_pid = ? AND stage_version = expected_stage_version`.
- **Collision.** If a user moves a deal after the snapshot, its version no
  longer matches, the update affects 0 rows, and the item is recorded as
  `skipped_conflict`. If the manual move is in flight, the job's update waits
  for its row lock, then re-checks the version and skips. **The manual move
  wins**: it is the more recent and more deliberate decision, and the job
  never overwrites it. A version counter is used rather than checking the
  current stage because a deal moved A → B → A would look untouched.
  Every skip is recorded with its reason: `skipped_conflict`,
  `skipped_already_in_target` (a user moved it there themselves) or
  `skipped_not_found` (deleted).
- **The test that would fail without it.** Two tests: a deal changed by hand
  after the snapshot, and a manual move still holding the row lock while the
  chunk runs (the chunk is observed blocking, then skips). Removing the
  `stage_version = expected_stage_version` condition makes both fail — the
  job overwrites the user's move. On the seeded data, a deal moved by hand
  through the API during a 49,900-deal job kept its manual stage and was
  recorded as `skipped_conflict`.
- **Backstop.** `stage_transitions_logs` is unique on
  `(workspaces_pid, opportunities_pid, stage_version)` and, for job moves,
  on `(bulk_jobs_pid, opportunities_pid)`: a replayed chunk can never record
  a second transition or move a deal twice for the same job.

## Observable progress: slow, stuck, failed

_Implemented._

`GET /bulk-moves/:pid` reads only committed columns of `bulk_jobs`, never a
worker's memory, so it tells the truth after any restart and from any API
instance. It returns `processed / total`, `moved`, `skipped`, `percent`,
`ratePerSecond` and `etaSeconds` (measured from `started_at`, set when a
worker first claims the job, so queue time isn't counted), and a derived
`state` with a human-readable `stateReason`:

| state                  | Rule                                                                 |
| ---------------------- | -------------------------------------------------------------------- |
| `queued` / `waiting`   | Not started; `waiting` = another job in this workspace is active     |
| `running`              | Last chunk committed within `BULK_SLOW_AFTER_SECONDS` (10)           |
| `slow`                 | Still progressing, but the last commit is older than that            |
| `retrying`             | Last attempt failed, retry scheduled (`lastError`, `nextAttemptAt`)  |
| `stuck`                | Due, no retry pending, no commit for `BULK_STUCK_AFTER_SECONDS` (60) |
| `completed` / `failed` | Final; `failed` carries the reason                                   |

The stuck threshold is longer than the lease (30 s) on purpose: by then a
dead worker's lease has expired, so "stuck" means no worker took over, not
just a slow chunk. The normal pause between chunks is not a retry. The rules
are a pure function with unit tests for every state; observed live after a
`kill -9` (short thresholds): `running` → `slow` after 4 s → `stuck` after
9 s → `completed` once a new worker started.

## Snapshot vs live filter set

_Implemented._

**Snapshot.** The job moves exactly the deals that matched when its snapshot
was built (`bulk_job_items`, one statement, so one consistent view). A
deal that starts matching later is not pulled in; one that
stops matching because a user moved it is skipped by the version check.

Why: the user acted on a set they saw; a live set makes `total` drift,
lets progress go backwards, and makes "resume at 30,000" meaningless
because moved deals drop out of the filter and shift every position.

Consequence: the snapshot is taken when the worker starts the job (normally
within seconds of the request), not at the exact moment of the click, and
it costs one `bulk_job_items` row per deal (a few MB per 50k job).

## Isolation

_Implemented._

- **Between workspaces:** at most one job per workspace is snapshotting or
  running. The claim skips a queued job whose workspace already has an
  active one, and the partial unique index `one_running_job_per_workspace`
  rejects the loser if two workers race (tested). A busy tenant queues
  behind itself instead of taking more worker capacity.
- **Within a workspace:** short chunk transactions (`BULK_CHUNK_SIZE`,
  default 500) with a pause between chunks (`BULK_CHUNK_PAUSE_MS`, default
  200 ms). The pause is `bulk_jobs.next_run_at`, so a paused job holds no
  connection or lock, and an idle worker sleeps exactly until the next job
  is due (capped at the poll interval) rather than a whole poll interval.
  Measured: of a 49,900-deal move's 22.4 s, about 20 s is deliberate pause
  (100 chunks × 200 ms) — the database work itself is a few seconds.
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

Measured so far (Apple Silicon laptop, Postgres in Docker): seeding the
500k workspace takes about 37 s; a page of the largest stage (110k deals) is
served by `opp_stage_list` in under 1 ms; a 49,900-deal move takes 22.4 s
with default pacing (snapshot 1 s), about 2,200 deals/s.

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
