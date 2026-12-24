import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Opportunity } from '../database/entities/opportunity.entity.js';
import { Owner } from '../database/entities/owner.entity.js';
import { Stage } from '../database/entities/stage.entity.js';
import { OpportunitiesController } from './controllers/opportunities.controller.js';
import { OpportunitiesService } from './services/opportunities.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Opportunity, Owner, Stage])],
  controllers: [OpportunitiesController],
  providers: [OpportunitiesService],
})
export class OpportunitiesModule {}
