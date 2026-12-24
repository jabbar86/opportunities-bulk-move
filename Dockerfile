# deps: all dependencies, shared by the stages below.
FROM node:24.24.0-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts skips the husky git-hook install, which needs a git repo.
RUN npm ci --ignore-scripts

# dev: source, tests and the compiled build. Used to run the test suite.
FROM deps AS dev
COPY tsconfig.json tsconfig.build.json nest-cli.json vitest.config.ts ./
COPY src ./src
COPY test ./test
RUN npm run build

# runtime: production dependencies and the build only. Runs the API, the
# worker, migrations and the seeder.
FROM node:24.24.0-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=dev /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
