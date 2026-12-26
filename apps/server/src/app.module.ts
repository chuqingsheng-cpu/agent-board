import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { TasksModule } from './tasks/tasks.module';

@Module({ imports: [DbModule, AuthModule, TasksModule], controllers: [HealthController] })
export class AppModule {}
