import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BulkJobQueue } from '../bulk-moves/services/bulk-job-queue.service.js';
import { BulkJobRunner } from '../bulk-moves/services/bulk-job-runner.service.js';
import { ChunkService } from '../bulk-moves/services/chunk.service.js';
import { SnapshotService } from '../bulk-moves/services/snapshot.service.js';
import {
  BULK_MOVE_CONFIG,
  bulkMoveConfig,
} from '../config/bulk-move.config.js';
import { databaseOptions } from '../database/database.config.js';
import { BulkMoveWorker } from './bulk-move.worker.js';

// The background worker: no HTTP server, only the job loop and what it needs.
@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: () => databaseOptions() }),
  ],
  providers: [
    { provide: BULK_MOVE_CONFIG, useFactory: bulkMoveConfig },
    BulkJobQueue,
    SnapshotService,
    ChunkService,
    BulkJobRunner,
    BulkMoveWorker,
  ],
})
export class WorkerModule {}
