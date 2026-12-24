# Bulk Move

Moves up to 50,000 opportunities that match a filter into another stage, in
the background. This page grows with each step; so far it covers submitting a
job and reading its progress. The worker that does the moving comes next.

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
worker restarts:

| Field              | Meaning                                                    |
| ------------------ | ---------------------------------------------------------- |
| `status`           | `queued`, `snapshotting`, `running`, `completed`, `failed` |
| `total`            | Deals in the snapshot; `null` until the worker builds it   |
| `processed`        | Deals handled so far (`moved + skipped`)                   |
| `moved`, `skipped` | Committed outcomes                                         |
| `lastError`        | Last failure message                                       |
| `lastProgressAt`   | When the last chunk committed                              |
| `finishedAt`       | When the job completed or failed                           |

Jobs from another workspace return `404`.
