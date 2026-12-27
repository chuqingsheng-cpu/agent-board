import { Module } from '@nestjs/common';
import { LeaseSweeper } from './lease.sweeper';
import { TaskQueries } from './task.queries';
import { AttachmentStore } from './attachment.store';
import { TaskStore } from './task.store';

@Module({
  providers: [TaskStore, TaskQueries, LeaseSweeper, AttachmentStore],
  exports: [TaskStore, TaskQueries, AttachmentStore],
})
export class TasksModule {}
