import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AdminModule } from './admin/admin.module';
import { AgentModule } from './agent/agent.module';
import { AuthModule } from './auth/auth.module';
import { DomainErrorFilter } from './common/errors.filter';
import { DbModule } from './db/db.module';
import { EventsModule } from './events/event-bus';
import { HealthController } from './health.controller';
import { CronController } from './internal/cron.controller';
import { InstallController, PluginController } from './plugin/plugin.controller';
import { ProjectsModule } from './projects/projects.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [
    DbModule,
    EventsModule,
    AuthModule,
    ProjectsModule,
    TasksModule,
    AgentModule,
    AdminModule,
  ],
  controllers: [HealthController, CronController, PluginController, InstallController],
  providers: [{ provide: APP_FILTER, useClass: DomainErrorFilter }],
})
export class AppModule {}
