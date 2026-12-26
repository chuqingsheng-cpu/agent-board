import { Module } from '@nestjs/common';
import { LeaseSweeper } from './lease.sweeper';
import { TaskQueries } from './task.queries';
import { TaskStore } from './task.store';

@Module({ providers: [TaskStore, TaskQueries, LeaseSweeper], exports: [TaskStore, TaskQueries] })
export class TasksModule {}
