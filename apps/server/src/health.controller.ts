import { Controller, Get } from '@nestjs/common';
import { LEASE_MINUTES } from '@ab/shared';

@Controller()
export class HealthController {
  /** /api/health 走网关的 /api 路由，上线后用它确认云函数通了。 */
  @Get(['healthz', 'api/health'])
  health() {
    return { ok: true, leaseMinutes: LEASE_MINUTES };
  }
}
