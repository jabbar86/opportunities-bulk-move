import { defineConfig } from 'vitest/config';
import { loadEnv } from './src/config/load-env.js';
import { TEST_SCHEMA } from './test/test-schema.js';

// Same connection settings as the app; test workers inherit them.
loadEnv();

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    env: { DB_SCHEMA: TEST_SCHEMA },
    globalSetup: ['./test/global-setup.ts'],
  },
});
