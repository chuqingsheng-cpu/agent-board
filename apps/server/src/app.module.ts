import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AgentModule } from './agent/agent.module';
import { AuthModule } from './auth/auth.module';
import { DomainErrorFilter } from './common/errors.filter';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { ProjectsModule } from './projects/projects.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [DbModule, AuthModule, ProjectsModule, TasksModule, AgentModule],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: DomainErrorFilter }],
})
export class AppModule {}
