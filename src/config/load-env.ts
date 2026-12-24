import { existsSync } from 'node:fs';

// Loads .env into process.env when the file exists. Variables already set in
// the environment win, so values from Docker or CI are never overridden.
export function loadEnv(path = '.env'): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
