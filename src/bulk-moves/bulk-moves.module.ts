import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  BULK_MOVE_CONFIG,
  bulkMoveConfig,
} from '../config/bulk-move.config.js';
import { BulkJob } from '../database/entities/bulk-job.entity.js';
import { Stage } from '../database/entities/stage.entity.js';
import { BulkMovesController } from './controllers/bulk-moves.controller.js';
import { BulkMovesService } from './services/bulk-moves.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([BulkJob, Stage])],
  controllers: [BulkMovesController],
  providers: [
    { provide: BULK_MOVE_CONFIG, useFactory: bulkMoveConfig },
    BulkMovesService,
  ],
})
export class BulkMovesModule {}
