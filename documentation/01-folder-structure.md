# Folder Structure

```text
opportunities-bulk-move/
├── src/                          Application source (compiled to dist/)
│   ├── main.ts                   Entry point: creates the Nest app, enables shutdown hooks, starts HTTP
│   ├── app.module.ts             Root module: wires the TypeORM connection and controllers
│   ├── swagger.ts                OpenAPI docs, served at /docs
│   ├── config/
│   │   ├── load-env.ts           Loads .env into process.env (environment wins)
│   │   └── app-env.ts            Reads and validates APP_ENV
│   ├── database/
│   │   └── database.config.ts    TypeORM connection options from the DB_* variables
│   └── health/
│       └── health.controller.ts  GET /health
├── test/                         End-to-end tests (Vitest + Supertest)
│   ├── health.e2e-spec.ts        GET /health returns ok
│   ├── database.e2e-spec.ts      App connects to the test schema on Postgres 18
│   ├── global-setup.ts           Refuses unless APP_ENV is local/test; recreates the test schema
│   └── test-schema.ts            Name of the test schema
├── documentation/                Project documentation (start at 00-documentation.md)
├── .husky/                       Git hooks
│   ├── pre-commit                lint-staged, then typecheck
│   ├── commit-msg                commitlint (Conventional Commits)
│   └── pre-push                  npm test
├── docker-compose.yml            Postgres 18 on localhost:5433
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
