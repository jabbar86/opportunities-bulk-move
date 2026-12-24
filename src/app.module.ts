import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { databaseOptions } from './database/database.config.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    // useFactory reads the environment when the app starts, not when this
    // file is imported, so tests can point it at the test schema.
    TypeOrmModule.forRootAsync({ useFactory: () => databaseOptions() }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
