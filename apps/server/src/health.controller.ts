import { Controller, Get } from '@nestjs/common';
import { LEASE_MINUTES } from '@ab/shared';

@Controller()
export class HealthController {
  @Get('healthz')
  health() {
    return { ok: true, leaseMinutes: LEASE_MINUTES };
  }
}
