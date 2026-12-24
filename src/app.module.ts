import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BulkMovesModule } from './bulk-moves/bulk-moves.module.js';
import { databaseOptions } from './database/database.config.js';
import { HealthController } from './health/health.controller.js';
import { OpportunitiesModule } from './opportunities/opportunities.module.js';
import { OwnersModule } from './owners/owners.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

@Module({
  imports: [
    // useFactory reads the environment when the app starts, not when this
    // file is imported, so tests can point it at the test schema.
    TypeOrmModule.forRootAsync({ useFactory: () => databaseOptions() }),
    WorkspacesModule,
    OwnersModule,
    OpportunitiesModule,
    BulkMovesModule,
  ],
  controllers: [HealthController],
  providers: [
    // Registered here rather than in main.ts so the e2e tests, which build the
    // app from AppModule, validate requests exactly like the running app.
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
  ],
})
export class AppModule {}
