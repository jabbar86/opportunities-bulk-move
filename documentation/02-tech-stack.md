# Technical Stack

Versions are the ones installed from `package-lock.json`.

## Runtime and infrastructure

| Component  | Version          | Purpose                                          |
| ---------- | ---------------- | ------------------------------------------------ |
| Node.js    | 24 (`>=24.15.0`) | Runtime; the project is ESM (`"type": "module"`) |
| PostgreSQL | 18.7 (Alpine)    | Primary datastore; built-in `uuidv7()` for keys  |
| Docker     | Compose v2       | Runs Postgres locally (`docker-compose.yml`)     |

## Dependencies

| Package                    | Version | Purpose                                             |
| -------------------------- | ------- | --------------------------------------------------- |
| `@nestjs/common`           | 12.7.6  | NestJS core decorators and utilities                |
| `@nestjs/core`             | 12.7.6  | NestJS application runtime and dependency injection |
| `@nestjs/platform-express` | 12.7.6  | HTTP server adapter (Express)                       |
| `@nestjs/swagger`          | 12.2.0  | OpenAPI document and Swagger UI at `/docs`          |
| `@nestjs/typeorm`          | 12.0.4  | Registers the TypeORM connection in Nest            |
| `typeorm`                  | 1.1.4   | ORM, transactions and raw SQL access                |
| `pg`                       | 8.23.1  | PostgreSQL driver used by TypeORM                   |
| `reflect-metadata`         | 0.2.2   | Decorator metadata required by Nest and TypeORM     |
| `rxjs`                     | 7.8.2   | Reactive streams, required by Nest                  |
| `class-validator`          | 0.15.1  | Request validation (DTO decorators)                 |
| `class-transformer`        | 0.5.1   | Converts query strings and bodies into DTO types    |

## Development dependencies

| Package                           | Version  | Purpose                                  |
| --------------------------------- | -------- | ---------------------------------------- |
| `typescript`                      | 6.0.3    | Compiler and type checker                |
| `@nestjs/cli`                     | 12.1.0   | `nest build` / `nest start`              |
| `@nestjs/schematics`              | 12.1.0   | Code generators for the Nest CLI         |
| `@nestjs/testing`                 | 12.7.6   | Builds Nest modules inside tests         |
| `vitest`                          | 5.1.2    | Test runner                              |
| `@vitest/coverage-v8`             | 5.1.2    | Coverage reports (`npm run test:cov`)    |
| `vite`                            | 8.4.5    | Transform pipeline used by Vitest        |
| `supertest`                       | 7.3.2    | HTTP assertions in e2e tests             |
| `oxlint`                          | 1.99.0   | Linter                                   |
| `oxlint-tsgolint`                 | 7.1.2000 | Type-aware lint rules for oxlint         |
| `prettier`                        | 3.10.3   | Formatter                                |
| `husky`                           | 9.1.7    | Git hooks                                |
| `lint-staged`                     | 17.7.1   | Lints and formats staged files on commit |
| `@commitlint/cli`                 | 21.3.0   | Checks commit messages                   |
| `@commitlint/config-conventional` | 21.3.0   | Conventional Commits rules               |
| `source-map-support`              | 0.5.21   | Maps stack traces back to TypeScript     |
| `@types/node`                     | 24.19.5  | Node.js type definitions                 |
| `@types/express`                  | 5.0.6    | Express type definitions                 |
| `@types/supertest`                | 7.2.1    | Supertest type definitions               |
| `@types/pg`                       | 8.23.1   | pg type definitions                      |
