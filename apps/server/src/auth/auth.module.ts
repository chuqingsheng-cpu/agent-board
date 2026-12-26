import { Global, Module } from '@nestjs/common';
import { AgentMeController } from './agent-me.controller';
import { AgentsService } from './agents.service';
import { AUTH_CONFIG, loadAuthConfig } from './auth.config';
import { AuthController } from './auth.controller';
import { AdminGuard, AgentGuard } from './guards';
import { LoginLimiter } from './login.limiter';

@Global()
@Module({
  controllers: [AuthController, AgentMeController],
  providers: [
    { provide: AUTH_CONFIG, useFactory: () => loadAuthConfig() },
    AgentsService,
    AdminGuard,
    AgentGuard,
    LoginLimiter,
  ],
  exports: [AUTH_CONFIG, AgentsService, AdminGuard, AgentGuard, LoginLimiter],
})
export class AuthModule {}
