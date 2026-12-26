import { Module } from '@nestjs/common';
import { LeaseSweeper } from './lease.sweeper';
import { TaskStore } from './task.store';

@Module({ providers: [TaskStore, LeaseSweeper], exports: [TaskStore] })
export class TasksModule {}
