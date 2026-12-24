# Local setup

## Requirements

- Docker with Compose v2
- Node.js 24 (see `.nvmrc`)

## Start Postgres

```sh
npm install
cp .env.example .env
npm run db:up
```

Docker compose reads `.env` automatically and creates the user, password and
database from the `DB_*` values. Those are applied only when the volume is
first created; after changing them, reset the volume (below).

`db:up` runs `docker compose up -d --wait postgres` and returns once the
database is healthy.

| Setting  | Value                                        |
| -------- | -------------------------------------------- |
| Image    | `postgres:18.7-alpine`                       |
| Host     | `localhost`                                  |
| Port     | `5433` (not 5432, to avoid a local Postgres) |
| User     | `app`                                        |
| Password | `app`                                        |
| Database | `opportunities`                              |

Open a psql shell:

```sh
docker compose exec postgres psql -U app -d opportunities
```

## Create the tables

```sh
npm run migration:run      # apply pending migrations to DB_SCHEMA (default public)
npm run migration:revert   # undo the last one
```

Migrations are hand-written SQL in `src/database/migrations/`, listed in order
in `index.ts`. TypeORM records applied ones in a `migrations` table, so running
again is a no-op. Entities never change the schema (`synchronize: false`).

## Seed development data

```sh
npm run seeder:run              # every seeder in src/database/seeders/index.ts
npm run seeder:run -- <name>    # one seeder by name
```

Seeders refuse to run unless `APP_ENV=local`, and each runs in its own
transaction. No seeders are registered yet.

## Connect the app

The app loads `.env` at startup, then connects through TypeORM using the
`DB_*` variables and works in the schema named by `DB_SCHEMA` (default
`public`). Values already set in the environment win over `.env`, for example
`DB_PASSWORD=other npm run start:dev`. It also validates `APP_ENV` (`local`,
`test` or `production`) and refuses to start on any other value.

The app cannot finish starting without a database connection, so a successful
start plus `curl localhost:3000/health` confirms it is connected.

```sh
npm run start:dev
```

## Run the tests

```sh
npm test
```

Tests use the same database as the app but a separate **`test` schema**. At
the start of every run, `test/global-setup.ts` drops and recreates that
schema and applies all migrations to it, so tests always start with empty
tables on the latest schema and can wipe tables freely without touching the
data in `public`. The schema is left in place afterwards so a
failed run can be inspected:

```sh
docker compose exec postgres psql -U app -d opportunities -c '\dt test.*'
```

Tests refuse to run unless `APP_ENV` is `local` or `test`, so they can never
run against an environment marked `production`. Postgres must be running
(`npm run db:up`), including for the husky pre-push hook. Two test runs at the same time would share the `test` schema, so run one
at a time.

## Stop or reset

```sh
docker compose stop      # stop, keep data
docker compose down -v   # remove the container and delete all data
```
