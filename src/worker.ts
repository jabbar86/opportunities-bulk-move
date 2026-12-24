import { NestFactory } from '@nestjs/core';
import { appEnv } from './config/app-env.js';
import { bulkMoveConfig } from './config/bulk-move.config.js';
import { loadEnv } from './config/load-env.js';
import { BulkMoveWorker } from './worker/bulk-move.worker.js';
import { WorkerModule } from './worker/worker.module.js';

// Entry point for the background worker (`npm run start:worker`).
async function bootstrap() {
  loadEnv();
  appEnv();
  bulkMoveConfig();

  const app = await NestFactory.createApplicationContext(WorkerModule);
  const worker = app.get(BulkMoveWorker);

  // SIGTERM/SIGINT finish the current unit of work before exiting. A hard
  // kill (SIGKILL) skips this; the job's lease then expires and another
  // worker resumes it.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => worker.stop());
  }

  await worker.run();
  await app.close();
}
await bootstrap();
