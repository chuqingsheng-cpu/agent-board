import { Module } from '@nestjs/common';
import { McpController } from '../mcp/mcp.controller';
import { TasksModule } from '../tasks/tasks.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';

@Module({
  imports: [TasksModule],
  controllers: [AgentController, McpController],
  providers: [AgentService],
})
export class AgentModule {}
