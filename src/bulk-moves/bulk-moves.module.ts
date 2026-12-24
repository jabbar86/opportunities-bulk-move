import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BulkJob } from '../database/entities/bulk-job.entity.js';
import { Stage } from '../database/entities/stage.entity.js';
import { BulkMovesController } from './controllers/bulk-moves.controller.js';
import { BulkMovesService } from './services/bulk-moves.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([BulkJob, Stage])],
  controllers: [BulkMovesController],
  providers: [BulkMovesService],
})
export class BulkMovesModule {}
