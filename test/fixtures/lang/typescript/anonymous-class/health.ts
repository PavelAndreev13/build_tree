import { Controller, Get } from './http';
import { BaseController } from './base';

// Liveness and readiness probes.
@Controller('/health')
export default class extends BaseController implements Probe {
  private startedAt: number;

  get uptime(): number {
    return Date.now() - this.startedAt;
  }

  static ping(): string {
    return 'pong';
  }

  @Get('/ping')
  // Kept separate from the static helper.
  ping(): string {
    return 'pong';
  }
}
