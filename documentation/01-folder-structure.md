# Folder Structure

```text
opportunities-bulk-move/
├── src/                          Application source (compiled to dist/)
│   ├── main.ts                   Entry point: creates the Nest app, enables shutdown hooks, starts HTTP
│   ├── worker.ts                 Entry point for the bulk-move worker (no HTTP)
│   ├── app.module.ts             Root module: wires the TypeORM connection and controllers
│   ├── swagger.ts                OpenAPI docs, served at /docs
│   ├── config/
│   │   ├── load-env.ts           Loads .env into process.env (environment wins)
│   │   ├── app-env.ts            Reads and validates APP_ENV
│   │   ├── bulk-move.config.ts   Reads and validates BULK_CHUNK_SIZE / BULK_CHUNK_PAUSE_MS
│   │   └── read-int-env.ts       Shared integer env-var parsing with range checks
│   ├── database/
│   │   ├── database.config.ts    TypeORM connection options from the DB_* variables
│   │   ├── entities/             One TypeORM entity per table (columns only, no relations)
│   │   ├── migrations/           Hand-written SQL migrations; index.ts lists them in order
│   │   ├── postgres.ts           Postgres error-code helpers
│   │   ├── seeders/              Development data seeders; index.ts lists them in run order
│   │   │   └── pipelines.seeder.ts   1 large (500k) + 5 small workspaces, per the brief
│   │   ├── run-migrations.ts     Apply / revert migrations for a given schema
│   │   ├── migrate.ts            CLI for npm run migration:run / migration:revert
│   │   └── seed.ts               CLI for npm run seeder:run (refuses unless APP_ENV=local)
│   ├── common/
│   │   ├── dto/pagination.query.ts    Shared ?limit= & ?cursor= query
│   │   ├── idempotency-key.decorator.ts  @IdempotencyKey(): reads the Idempotency-Key header
│   │   └── workspace-id.decorator.ts  WorkspaceGuard (400/404) and @WorkspaceId() for X-Workspace-Id
│   ├── health/
│   │   └── health.controller.ts  GET /health
│   ├── bulk-moves/               Part 2: bulk stage move
│   │   ├── services/bulk-moves.service.ts       Submit (idempotent) and read jobs (API)
│   │   ├── services/bulk-job-queue.service.ts   Claim, fail and retry jobs; the table is the queue
│   │   ├── services/snapshot.service.ts         Freeze matching deals into bulk_job_items
│   │   ├── services/chunk.service.ts            Move one chunk: compare-and-set, logs, outcomes, cursor
│   │   ├── services/bulk-job-runner.service.ts  One unit of work: claim, advance, release
│   │   ├── utils/request-hash.ts Filter normalisation and the idempotency fingerprint
│   │   ├── utils/filter-sql.ts   Filter → parameterised SQL conditions
│   │   ├── utils/job-progress.ts Derives state (running/slow/stuck/…), rate and ETA
│   │   └── utils/permanent-job-error.ts  Failures that are not retried
│   ├── worker/                   Worker process: module and polling loop
│   ├── tools/
│   │   ├── job-checks.ts         What "a finished bulk move is correct" means (shared)
│   │   ├── verify-bulk-job.ts    npm run job:verify: run those checks on one job
│   │   └── benchmark.ts          npm run benchmark: bulk move, latency, kill-and-resume
│   ├── workspaces/               Workspaces API: tenant + pipeline stages (constants/ holds the default pipeline)
│   ├── owners/                   Owners API (same layout as opportunities, no utils/)
│   └── opportunities/            Part 1 API
│       ├── opportunities.module.ts
│       ├── controllers/          HTTP routes (create, move, list in stage)
│       ├── services/             Business logic and database access (TypeORM)
│       ├── dto/                  Validated request bodies and response shapes
│       ├── interfaces/           Internal types (page result, page cursor)
│       └── utils/                Cursor encoding and decoding
├── test/                         End-to-end tests (Vitest + Supertest)
│   ├── health.e2e-spec.ts        GET /health returns ok
│   ├── opportunities.e2e-spec.ts Part 1 API: tenant isolation, concurrent moves, pagination
│   ├── workspaces.e2e-spec.ts    Workspaces API and the full flow through the API
│   ├── owners.e2e-spec.ts        Owners API: unique email, isolation, pagination, use in opportunities
│   ├── bulk-move-chunks.e2e-spec.ts  Move phase: collisions, lock wait, crash + resume, pacing
│   ├── bulk-move-worker.e2e-spec.ts  Worker: snapshot, filters, limits, cap, fencing, crash + retry
│   ├── bulk-moves.e2e-spec.ts    Bulk move submit: idempotency (incl. forced race), validation, isolation
│   ├── pipelines-seeder.e2e-spec.ts  Seeder: counts, funnel, 18-month spread, re-runs
│   ├── workspace-guard.e2e-spec.ts  Unknown/deleted/malformed X-Workspace-Id on every endpoint
│   ├── fixtures.ts               Fresh workspace/stages/owner per test; addDeals, queueJob helpers
│   ├── database.e2e-spec.ts      App connects to the test schema on Postgres 18
│   ├── global-setup.ts           Refuses unless APP_ENV is local/test; recreates and migrates the test schema
│   └── test-schema.ts            Name of the test schema
├── documentation/                Project documentation (start at 00-documentation.md)
├── .husky/                       Git hooks
│   ├── pre-commit                lint-staged, then typecheck
│   ├── commit-msg                commitlint (Conventional Commits)
│   └── pre-push                  npm test
├── benchmarks/                   Raw benchmark results (JSON), summarised in BENCHMARKS.md
├── Dockerfile                    dev (tests) and runtime (API, worker, migrate, seed) images
├── .dockerignore
├── docker-compose.yml            Postgres, migrate, seed, API, worker, tests
├── .env.example                  Environment variables and their defaults (copy to .env)
├── package.json                  Scripts, dependencies, lint-staged config
├── tsconfig.json                 TypeScript settings (ESM, nodenext, strict)
├── tsconfig.build.json           Build-only settings: compiles src/ only
├── nest-cli.json                 Nest CLI settings
├── vitest.config.ts              Test settings; points the app at the test schema
├── .oxlintrc.json                Linter rules
├── .prettierrc                   Formatter settings
├── .commitlintrc.json            Commit message rules
├── .nvmrc                        Node.js version
└── README.md                     Project overview and getting started
```

Generated or local-only, not committed: `node_modules/`, `dist/`, `coverage/`, `.env`.
