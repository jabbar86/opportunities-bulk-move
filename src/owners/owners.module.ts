import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Owner } from '../database/entities/owner.entity.js';
import { OwnersController } from './controllers/owners.controller.js';
import { OwnersService } from './services/owners.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Owner])],
  controllers: [OwnersController],
  providers: [OwnersService],
})
export class OwnersModule {}
