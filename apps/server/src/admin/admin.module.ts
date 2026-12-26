import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { AdminController } from './admin.controller';
import { OverviewService } from './overview.service';

@Module({ imports: [TasksModule], controllers: [AdminController], providers: [OverviewService] })
export class AdminModule {}
