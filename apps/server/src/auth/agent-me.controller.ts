import { Controller, Get, UseGuards } from '@nestjs/common';
import type { AgentRow } from './agents.service';
import { AgentGuard, CurrentAgent } from './guards';

@Controller('api/agent')
@UseGuards(AgentGuard)
export class AgentMeController {
  /** agent 用来确认令牌能用：返回自己的名字和能进的项目 id。 */
  @Get('me')
  me(@CurrentAgent() a: AgentRow) {
    return { id: a.id, name: a.name, kind: a.kind, projectIds: a.project_ids };
  }
}
