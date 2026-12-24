import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { appEnv } from './config/app-env.js';
import { loadEnv } from './config/load-env.js';
import { setupSwagger } from './swagger.js';

async function bootstrap() {
  loadEnv();
  appEnv();

  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  setupSwagger(app);
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
