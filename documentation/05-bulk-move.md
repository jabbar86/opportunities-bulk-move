# Bulk Move

Moves up to 50,000 opportunities that match a filter into another stage, in
the background. This page grows with each step; it covers submitting a job,
reading its progress, and the worker's snapshot and move phases.

## Submit

`POST /bulk-moves` with `X-Workspace-Id` and an `Idempotency-Key` header
(any string up to 255 characters, chosen by the client — a UUID works well).

```json
{
  "filter": {
    "stagesPid": "…",
    "ownersPid": "…",
    "status": "open",
    "amountMin": 500000,
    "amountMax": 2000000,
    "currency": "INR",
    "createdFrom": "2026-06-01",
    "createdTo": "2026-12-31"
  },
  "targetStagesPid": "…"
}
```

- Every filter field is optional and they combine with AND. An empty filter
  matches the whole workspace.
- `amountMin`/`amountMax` are minor units and require `currency`, because
  amounts in different currencies can't be compared. Ranges are inclusive and
  must not be inverted.
- The target stage must exist in this workspace (`422` otherwise).

The request only records a `queued` job and returns at once (about 100 ms
against the 500k-row workspace); matching and moving happen in the worker.

| Response | When                                                           |
| -------- | -------------------------------------------------------------- |
| `202`    | New job. `Location: /bulk-moves/{bulkJobsPid}`                 |
| `200`    | Retry with the same key and the same request: the original job |
| `409`    | Same key, different request                                    |
| `400`    | Missing/invalid `Idempotency-Key`, or invalid filter           |
| `422`    | Target stage not in this workspace                             |

## Idempotency model

- **Key:** `(workspaces_pid, idempotency_key)`, enforced by the
  `bulk_jobs_idempotency` unique index. The dedupe state lives in Postgres,
  so it survives process restarts and is shared by every API instance.
- **Fingerprint:** a SHA-256 of the normalised request (filter fields in a
  fixed order, dates converted to one ISO format, plus the target stage),
  stored as `request_hash`. Equivalent requests — for example
  `2026-01-01` and `2026-01-01T00:00:00.000Z` — match; a different request
  under a used key is rejected with `409` rather than silently returning a
  job the client didn't ask for.
- **Flow:** look the key up first, so a retry is answered from the original
  job even if, say, the target stage was deleted since. Otherwise validate
  and `INSERT … ON CONFLICT DO NOTHING`. If a concurrent request with the
  same key inserted between the lookup and the insert, nothing is inserted
  and the response comes from that winning job.
- **Tested:** a test forces that race (the lookup misses while the job
  already exists). With `ON CONFLICT DO NOTHING` it returns `200` with the
  original job; with it removed, the same test fails with a `500`.
- **Where a retry can still slip through:** a client that sends a new key on
  each retry creates a new job each time; nothing server-side can tell those
  apart. Keys are kept as long as job rows are, so a retry arriving after old
  jobs are purged would also create a new job.

## Progress

`GET /bulk-moves/{bulkJobsPid}` returns the job, read from committed columns
of `bulk_jobs` (never an in-memory counter), so it stays accurate across
worker restarts.

```json
{
  "status": "running",
  "state": "slow",
  "stateReason": "Still running, but the last progress was 12s ago",
  "total": 49900,
  "processed": 25000,
  "moved": 24990,
  "skipped": 10,
  "percent": 50.1,
  "ratePerSecond": 967,
  "etaSeconds": 26,
  "failedAttempts": 0,
  "lastError": null,
  "nextAttemptAt": null,
  "startedAt": "…",
  "lastProgressAt": "…",
  "finishedAt": null
}
```

`state` is what a user should look at:

| state       | Meaning                                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `queued`    | Waiting for a worker                                                                                                                         |
| `waiting`   | Another bulk move in this workspace is running; this one starts after it                                                                     |
| `running`   | A chunk committed within the last `BULK_SLOW_AFTER_SECONDS` (10 s)                                                                           |
| `slow`      | Still progressing, but the last commit is older than that                                                                                    |
| `retrying`  | The last attempt failed; a retry is scheduled at `nextAttemptAt`                                                                             |
| `stuck`     | Nothing committed for `BULK_STUCK_AFTER_SECONDS` (60 s) and no retry due: no worker is processing it (also: queued that long with no worker) |
| `completed` | Done; `stateReason` gives moved and skipped counts                                                                                           |
| `failed`    | Gave up; `stateReason` / `lastError` says why                                                                                                |

`status` is the stored lifecycle (`queued`, `snapshotting`, `running`,
`completed`, `failed`). `ratePerSecond` and `etaSeconds` are measured from
`startedAt`, when a worker first picked the job up.

Jobs from another workspace return `404`.

## Verifying a finished job

See also [BENCHMARKS.md](../BENCHMARKS.md) for measured throughput, latency and
kill-and-resume timings.

```sh
npm run job:verify -- <bulkJobsPid>
```

Checks that the job is correct and exits 1 if not: every snapshot item has
one outcome, `processed = total = moved + skipped`, exactly one transition
per moved deal with no deal repeated, moved deals are in the target stage
(unless moved again since), and every `skipped_conflict` deal really was
changed by someone else.

### Kill and resume

Measured on the seeded workspace: a 49,900-deal job, the worker killed with
`kill -9` at 25,000. The API reported `running`, then `slow`, then `stuck`
(with shortened thresholds); a new worker resumed at 25,000 once the lease
expired, finished the remaining 24,900 in 10.8 s, and `job:verify` passed
every check.

## Worker

The worker is a separate process with no HTTP server:

```sh
npm run start:worker       # built code (run `npm run build` first)
npm run start:worker:dev   # watch mode
```

It loops: claim one due job, advance it one unit, release it; when nothing
is due it sleeps `WORKER_POLL_INTERVAL_MS`. Several workers can run at once.
SIGTERM/SIGINT finish the current unit and exit; after a hard kill the job's
lease expires and any worker resumes it.

### Claiming and leases

- One statement claims the oldest due job with `FOR UPDATE SKIP LOCKED`, so
  workers never block each other, and increments `lease_epoch`.
- The lease lasts `BULK_LEASE_SECONDS`. Every write the worker makes checks
  that `lease_epoch` is still its own, so a worker that stalled and was taken
  over can't change the job any more.
- A queued job only starts if its workspace has no snapshotting or running
  job; later jobs for that workspace wait their turn.

### Snapshot

The first unit of a job freezes what it will move:

1. The job becomes `snapshotting`.
2. In one transaction: check the target stage still exists, insert every
   matching deal into `bulk_job_items` with its current `stage_version`,
   numbered `seq = 1..total` in pid order, then set `total`.
3. Deals already in the target stage are left out. Nothing left → the job is
   `completed` with `total = 0`. More than `BULK_MAX_ITEMS` (50,000) → the
   job is `failed` with `lastError = "Filter matches more than 50000
opportunities"`.

A failure part-way rolls the whole snapshot back. On the seeded 500k
workspace a 49,900-deal snapshot takes about 1.5 s.

### Move phase

After the snapshot the job is `running`, and each unit of work moves one
chunk of `BULK_CHUNK_SIZE` items (`seq > processed`), all in one transaction:

1. Each deal moves only if its `stage_version` still equals the version in
   the snapshot (compare-and-set); its transition is logged with the job's
   `bulkJobsPid`.
2. Each item gets an outcome:

   | Outcome                     | Meaning                                         |
   | --------------------------- | ----------------------------------------------- |
   | `moved`                     | Moved into the target stage                     |
   | `skipped_conflict`          | Someone moved it after the snapshot; left alone |
   | `skipped_already_in_target` | Someone already moved it into the target        |
   | `skipped_not_found`         | The deal no longer exists                       |
   | `skipped_target_deleted`    | The target stage was deleted mid-job            |

3. `processed`, `moved` and `skipped` advance, and the job pauses for
   `BULK_CHUNK_PAUSE_MS` before its next chunk (other jobs can run meanwhile),
   or becomes `completed` after the last one.

A manual move always wins: if a user moves a deal while the job is running,
the job skips it instead of overwriting it, even if the manual move is
holding the deal's lock at that very moment (the chunk waits, then skips).

If the worker dies mid-chunk, that chunk rolls back completely; the next
worker continues from `processed`, so every deal is moved exactly once.

On the seeded 500k workspace, moving 50,000 deals took 28.6 s with the
default settings, about 20 s of which is the deliberate pause between the
100 chunks.

### Failures and retries

| Failure                                | Result                                      |
| -------------------------------------- | ------------------------------------------- |
| Too many matches, target stage deleted | `failed` immediately, reason in `lastError` |
| Anything else (e.g. database error)    | Retried after 1 s, 2 s, 4 s … (max 60 s)    |
| `BULK_MAX_ATTEMPTS` failures in a row  | `failed`                                    |

### Configuration

| Variable                  | Default | Meaning                                       |
| ------------------------- | ------- | --------------------------------------------- |
| `BULK_MAX_ITEMS`          | 50000   | Most deals one job may match (1–50000)        |
| `BULK_LEASE_SECONDS`      | 30      | How long a claim lasts (5–600)                |
| `BULK_MAX_ATTEMPTS`       | 5       | Failures in a row before giving up (1–20)     |
| `WORKER_POLL_INTERVAL_MS` | 1000    | Idle poll interval (50–60000)                 |
| `BULK_CHUNK_SIZE`         | 500     | Deals per chunk (used by the move phase)      |
| `BULK_CHUNK_PAUSE_MS`     | 200     | Pause between chunks (used by the move phase) |
