# API (Part 1)

The foundation endpoints the bulk move builds on: workspaces, owners and
opportunities. Interactive docs are served
at `http://localhost:3000/docs`.

## Tenant scoping

Every request except `/workspaces` and `/health` needs an `X-Workspace-Id`
header. `WorkspaceGuard` checks it before anything else runs:

| Header                                     | Result                    |
| ------------------------------------------ | ------------------------- |
| Missing or not a UUID                      | `400`                     |
| A UUID with no workspace, or a deleted one | `404 Workspace not found` |
| An existing workspace                      | The request goes through  |

Beyond that, every query filters by the workspace, and the composite
`(workspaces_pid, …)` foreign keys reject writes that would point at another
workspace's stage or owner, so data can't cross workspaces even if a check
were missed.

## Workspaces

A workspace is a tenant. Create one first: the response gives the
`workspacesPid` to send as `X-Workspace-Id` on every other request, and the
`stagesPid` of each pipeline stage.

| Method | Path               | Result                                            |
| ------ | ------------------ | ------------------------------------------------- |
| POST   | `/workspaces`      | `201` with the workspace and its stages           |
| GET    | `/workspaces/:pid` | `200` with the workspace and its stages, or `404` |

These two need no `X-Workspace-Id` header: POST creates the tenant, and GET
names it in the path.

```json
{ "name": "Acme", "stages": ["Inbound", "Demo", "Won"] }
```

- `stages` is optional; without it the workspace gets the standard pipeline:
  New Lead → Contacted → Qualified → Proposal Sent → Negotiation → Closed Won.
- The workspace and its stages are created in one transaction, so a workspace
  never exists without a pipeline.
- Bulk-move pacing is not set per workspace through the API; it comes from the
  `BULK_CHUNK_SIZE` and `BULK_CHUNK_PAUSE_MS` environment variables.

## Owners

Every opportunity has an owner, so create owners first and use their
`ownersPid` when creating opportunities.

| Method | Path           | Result                                                                 |
| ------ | -------------- | ---------------------------------------------------------------------- |
| POST   | `/owners`      | `201` with the owner; `409` if the email is taken in this workspace    |
| GET    | `/owners`      | Active owners, oldest first; `?limit=` (1–100, default 25), `?cursor=` |
| GET    | `/owners/:pid` | `200`, or `404` if the owner is deleted or not in this workspace       |

```json
{ "name": "Ravi Kumar", "email": "ravi@acme.test" }
```

- Emails are stored lowercased, so uniqueness within a workspace ignores case.
  The same email can exist in different workspaces.
- `ownersPid` is a UUIDv7, which sorts by creation time, so the list uses it
  as its own cursor (`nextCursor` is the last owner's pid).
- Soft-deleted owners are hidden from the list and can't be assigned to new
  opportunities.

## Create an opportunity

`POST /opportunities`

```json
{
  "stagesPid": "01a2a78c-e132-73c3-ac10-24fd79489c41",
  "ownersPid": "01a2a78c-e132-7e2e-8417-756399ae68a0",
  "name": "Acme renewal",
  "amountMinor": 150000,
  "currency": "INR",
  "status": "open"
}
```

- `amountMinor` is an integer in the currency's smallest unit (paise, cents).
- `currency` is a 3-letter uppercase ISO 4217 code.
- `status` is optional: `open` (default), `won`, `lost` or `abandoned`.
- Unknown fields are rejected with `400`.

Returns `201` with the opportunity (`stageVersion` starts at `0`), or `422` if
the stage or the owner is deleted or not in this workspace.

## Move an opportunity

`POST /opportunities/:opportunitiesPid/move`

```json
{
  "toStagesPid": "01a2a78c-e132-7cce-9b6a-35ff68ab3b62",
  "expectedStageVersion": 0
}
```

In one transaction the service locks the row (`SELECT … FOR UPDATE`), moves
it, increments `stage_version` and inserts a `stage_transitions_logs` row with
`bulk_jobs_pid = NULL` (a manual move).

| Case                                                  | Result                            |
| ----------------------------------------------------- | --------------------------------- |
| Moved                                                 | `200`, `stageVersion` +1, log row |
| Already in `toStagesPid`                              | `200`, unchanged, no log row      |
| `expectedStageVersion` given and the deal moved since | `409`                             |
| Deal not in this workspace                            | `404`                             |
| Target stage deleted or not in this workspace         | `422`                             |

Concurrent moves of the same deal are serialised by the row lock, so
`stage_version` and the log always agree: versions `1..n` with no gaps, each
transition starting where the previous one ended. A bulk job that updates
the same row with `WHERE stage_version = expected` waits for the lock, sees
the new version and skips that row as a conflict.

## List opportunities in a stage

`GET /stages/:stagesPid/opportunities?limit=25&cursor=…`

```json
{
  "data": [{ "opportunitiesPid": "…", "stageVersion": 1, "…": "…" }],
  "nextCursor": "WyIyMDI2…"
}
```

- Newest first: `ORDER BY created_at DESC, opportunities_pid DESC`, served by
  the `opp_stage_list` index.
- Keyset pagination: pass `nextCursor` back as `?cursor=` for the next page;
  it is `null` on the last page. Unlike `OFFSET`, each page costs the same no
  matter how deep it is, and rows added meanwhile don't shift later pages.
- The cursor holds the last row's `created_at` as Postgres text, not a
  JavaScript `Date`, because `timestamptz` has microsecond precision and a
  `Date` would round it, making pages skip or repeat rows. The pid breaks ties
  between rows with the same `created_at`.
- `limit` is 1–100 (default 25). An invalid cursor or limit returns `400`.
