import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { TasksModule } from './tasks/tasks.module';

@Module({ imports: [DbModule, TasksModule], controllers: [HealthController] })
export class AppModule {}
