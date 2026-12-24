# Opportunities Bulk Move

Opportunities Bulk Move is a NestJS backend that moves large sets of CRM
**opportunities** (deals) from one pipeline stage to another in a single
action. A user submits a filter and a target stage, gets a job handle back
immediately, and follows the progress while up to **50,000** opportunities are
moved in the background.

The move must:

- apply only once, even if the same request is retried
- finish correctly if the worker is killed partway through
- report real progress, so users can tell slow, stuck and failed apart
- stay correct while users move the same opportunities by hand
- avoid slowing down other requests or other workspaces

> **Full documentation:** see the [Documentation Table of Contents](documentation/00-documentation.md).
> **Design decisions:** see [DESIGN.md](DESIGN.md). **Measured numbers:** see [BENCHMARKS.md](BENCHMARKS.md).

---

## Tech Stack (summary)

| Area          | Technology                                    |
| ------------- | --------------------------------------------- |
| Framework     | NestJS 12 (TypeScript 6, Node 24, ESM)        |
| Relational DB | PostgreSQL 18 via TypeORM 1.1 + pg            |
| API docs      | @nestjs/swagger (OpenAPI at `/docs`)          |
| Testing       | Vitest 5 + Supertest                          |
| Lint / format | oxlint (type-aware) + Prettier                |
| Git hooks     | husky + lint-staged + commitlint              |
| Build         | nest build (tsc)                              |
| Local infra   | Docker Compose (Postgres, API, worker, tests) |

See [Technical Stack](documentation/02-tech-stack.md) for the complete dependency list with versions.

---

## Prerequisites

- **Node.js** 24.15+ (see `.nvmrc`)
- **Docker** with Compose v2 (runs everything with one command; no local Postgres install needed)

---

## Environment Variables

Copy `.env.example` to `.env` (not committed). The same file configures both
the Postgres container (docker compose reads `.env` automatically) and the app
(loaded at startup with Node's `process.loadEnvFile`). Values already set in
the environment take precedence over `.env`, and every variable has a local
default, so the project also runs without a `.env` file.

| Variable                   | Purpose                                                            | Default         |
| -------------------------- | ------------------------------------------------------------------ | --------------- |
| `APP_ENV`                  | `local`, `test` or `production`; tests refuse to run in production | `local`         |
| `DB_HOST`                  | PostgreSQL host                                                    | `localhost`     |
| `DB_PORT`                  | PostgreSQL port (also the host port Docker publishes)              | `5433`          |
| `DB_USERNAME`              | PostgreSQL user (also creates it in the container)                 | `app`           |
| `DB_PASSWORD`              | PostgreSQL password                                                | `app`           |
| `DB_DATABASE`              | PostgreSQL database name                                           | `opportunities` |
| `DB_SCHEMA`                | Schema the app works in (tests use `test`)                         | `public`        |
| `DB_POOL_SIZE`             | Maximum connections in the pool                                    | `10`            |
| `PORT`                     | Application port                                                   | `3000`          |
| `BULK_CHUNK_SIZE`          | Opportunities moved per bulk-job chunk (1–10000)                   | `500`           |
| `BULK_CHUNK_PAUSE_MS`      | Pause between bulk-job chunks, in ms (0–60000)                     | `200`           |
| `BULK_MAX_ITEMS`           | Most opportunities one bulk move may match (1–50000)               | `50000`         |
| `BULK_LEASE_SECONDS`       | How long a worker's claim on a job lasts (5–600)                   | `30`            |
| `BULK_MAX_ATTEMPTS`        | Failures in a row before a job is marked failed (1–20)             | `5`             |
| `WORKER_POLL_INTERVAL_MS`  | How often an idle worker looks for jobs (50–60000)                 | `1000`          |
| `BULK_SLOW_AFTER_SECONDS`  | Progress older than this reports a job as `slow`                   | `10`            |
| `BULK_STUCK_AFTER_SECONDS` | No progress for this long reports it as `stuck`                    | `60`            |
| `SEED_LARGE_OPPORTUNITIES` | Opportunities in the large seed workspace                          | `500000`        |
| `SEED_SMALL_OPPORTUNITIES` | Opportunities in each of the 5 small seed workspaces               | `3000`          |

Changing `DB_USERNAME`, `DB_PASSWORD` or `DB_DATABASE` after the container was
first created requires resetting its volume (`docker compose down -v`).

See [Local Setup](documentation/03-local-setup.md) for details.

---

## Local Development

```bash
# 1. Install dependencies and create your .env
npm install
cp .env.example .env

# 2. Start PostgreSQL 18 in Docker (localhost:5433) and wait until healthy
npm run db:up

# 3. Create the tables and seed data (1 large + 5 small workspaces, ~40s)
npm run migration:run
npm run seeder:run   # prints each workspace's X-Workspace-Id

# 4. Start the API and, in another terminal, the bulk-move worker (watch mode)
npm run start:dev
npm run start:worker:dev

# 5. Run the tests (in a separate `test` schema of the same database)
npm test
```

On a successful boot the server listens on `http://localhost:3000`.

### Available scripts

| Script                           | Description                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `npm run build`                  | Compile TypeScript to `dist/` via `nest build`                                 |
| `npm run start`                  | Run the application via the Nest CLI                                           |
| `npm run start:dev`              | Run with watch mode (hot reload)                                               |
| `npm run start:debug`            | Run with debug + watch mode                                                    |
| `npm run start:prod`             | Run the production build (`node dist/main`)                                    |
| `npm run start:worker`           | Run the bulk-move worker from the build (`node dist/worker.js`)                |
| `npm run start:worker:dev`       | Run the worker in watch mode                                                   |
| `npm run db:up`                  | Start PostgreSQL in Docker and wait until healthy                              |
| `npm run migration:run`          | Apply pending migrations to `DB_SCHEMA`                                        |
| `npm run migration:revert`       | Undo the last applied migration                                                |
| `npm run seeder:run [-- <name>]` | Run all seeders, or one by name (only when `APP_ENV=local`)                    |
| `npm run job:verify -- <pid>`    | Check a finished bulk move is correct (exits 1 if not)                         |
| `npm run benchmark`              | Measure bulk move, interactive latency and kill-and-resume (see BENCHMARKS.md) |
| `npm run lint`                   | Run oxlint with type-aware rules                                               |
| `npm run format`                 | Format code with Prettier                                                      |
| `npm run typecheck`              | Type-check without emitting files                                              |
| `npm test`                       | Run all tests with Vitest                                                      |
| `npm run test:watch`             | Run tests in watch mode                                                        |
| `npm run test:cov`               | Run tests with a coverage report                                               |
| `npm run test:debug`             | Run tests with the Node inspector attached                                     |

---

## Server URLs

| Service      | URL                            | Notes                     |
| ------------ | ------------------------------ | ------------------------- |
| Health check | `http://localhost:3000/health` | Returns `{"status":"ok"}` |
| Swagger docs | `http://localhost:3000/docs`   | OpenAPI/Swagger UI        |

### API

Start by creating a workspace: it returns the `workspacesPid` and its stage ids.
Every other request needs that id in an `X-Workspace-Id` header; all data is
scoped to it.

| Method | Path                         | Description                                                                                                         |
| ------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| POST   | `/opportunities`             | Create a deal in a stage (`422` if the stage or owner is not in this workspace)                                     |
| POST   | `/opportunities/:pid/move`   | Move to another stage and record the transition; optional `expectedStageVersion` returns `409` if stale             |
| GET    | `/stages/:pid/opportunities` | Deals in a stage, newest first; `?limit=` (1–100, default 25) and `?cursor=`                                        |
| POST   | `/bulk-moves`                | Queue a bulk stage move (needs `Idempotency-Key`); `202` new, `200` retry, `409` key reused for a different request |
| GET    | `/bulk-moves/:pid`           | Job status and committed progress                                                                                   |
| POST   | `/workspaces`                | Create a workspace and its pipeline stages (no header)                                                              |
| GET    | `/workspaces/:pid`           | Workspace and its stages in order (no header)                                                                       |
| POST   | `/owners`                    | Create an owner (`409` if the email is already used in this workspace)                                              |
| GET    | `/owners`                    | Active owners, oldest first; `?limit=` and `?cursor=`                                                               |
| GET    | `/owners/:pid`               | One owner (`404` if not in this workspace)                                                                          |

See [API](documentation/04-api.md) for request and response details.

---

## Project Structure (overview)

```
opportunities-bulk-move/
├── src/
│   ├── config/            # .env loading, APP_ENV and bulk-move pacing config
│   ├── database/          # Connection config, entities, migrations, seeders
│   ├── common/            # Shared decorators and DTOs (X-Workspace-Id, pagination)
│   ├── health/            # Health check endpoint
│   ├── opportunities/     # Part 1 API: controllers, services, dto, interfaces, utils
│   ├── bulk-moves/        # Part 2: submit/poll API, and the job queue, snapshot and runner
│   ├── worker/            # Worker process module and polling loop
│   ├── tools/             # CLI tools (verify a finished bulk move)
│   ├── owners/            # Owners API: controllers, services, dto, interfaces
│   ├── workspaces/        # Workspaces API: creates a tenant with its pipeline stages
│   ├── app.module.ts      # Root NestJS module
│   ├── swagger.ts         # OpenAPI setup
│   ├── main.ts            # API bootstrap
│   └── worker.ts          # Worker bootstrap
├── test/                  # End-to-end tests (Vitest + Supertest)
├── documentation/         # This project's documentation
├── Dockerfile             # dev and runtime images
├── docker-compose.yml     # Postgres, migrate, seed, API, worker, tests
└── package.json
```

See [Folder Structure](documentation/01-folder-structure.md) for a detailed breakdown of every folder.

---

## Docker

**One command** brings everything up on a clean machine — Postgres, migrations,
a small seed dataset, the API, the bulk-move worker — and runs the test suite:

```bash
docker compose up --build
```

| Service    | What it does                                                       |
| ---------- | ------------------------------------------------------------------ |
| `postgres` | PostgreSQL 18.7, published on host port `5433`                     |
| `migrate`  | Applies migrations, then exits                                     |
| `seed`     | Seeds 1 workspace × 20,000 + 5 × 1,000 deals, then exits           |
| `api`      | The API on `http://localhost:3000` (`API_PORT` to change the port) |
| `worker`   | The bulk-move worker                                               |
| `tests`    | Runs the full test suite in its own schema, then exits             |

The seed prints each workspace's `X-Workspace-Id` (`docker compose logs seed`),
and the test results are in `docker compose logs tests`. The API and worker
keep running until `docker compose down`.

```bash
API_PORT=3100 docker compose up --build   # if port 3000 is taken
docker compose up -d --wait postgres      # Postgres only (npm run db:up)
docker compose exec postgres psql -U app -d opportunities
docker compose down        # stop, keep data
docker compose down -v     # also delete the data
```

The images are built in stages: `dev` (all dependencies, source and tests,
used by `tests`) and `runtime` (production dependencies and the build only,
used by everything else). The compose seed is deliberately small; the full
500k dataset for benchmarks is `npm run seeder:run`.

---

## Documentation

The complete documentation set lives in [`documentation/`](documentation/). Start at the [Table of Contents](documentation/00-documentation.md).

Key documents:

- [Folder Structure](documentation/01-folder-structure.md) — every directory and key file
- [Technical Stack](documentation/02-tech-stack.md) — complete dependency inventory
- [Local Setup](documentation/03-local-setup.md) — run Postgres in Docker, connect the app, run the tests
- [API](documentation/04-api.md) — endpoints, concurrency and pagination
- [Bulk Move](documentation/05-bulk-move.md) — submitting, idempotency, progress and the worker
