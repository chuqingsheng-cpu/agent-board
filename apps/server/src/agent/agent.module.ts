import { Module } from '@nestjs/common';
import { TasksModule } from '../tasks/tasks.module';
import { AgentController } from './agent.controller';

@Module({ imports: [TasksModule], controllers: [AgentController] })
export class AgentModule {}
