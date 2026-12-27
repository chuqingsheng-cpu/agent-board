import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupHttp } from './http.setup';
import { serveWeb } from './web.static';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // CloudBase 网关在前面，取真实来源 IP（登录限流用）
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  setupHttp(app);
  serveWeb(app);
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`agent-board server: http://localhost:${port}/healthz`);
}
void bootstrap();
