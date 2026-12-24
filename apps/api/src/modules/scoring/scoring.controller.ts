import {
  Controller,
  Get,
  Patch,
  Put,
  Param,
  Body,
} from '@nestjs/common';
import { ScoringService } from './scoring.service';
import { Roles } from '../../common/auth/roles.decorator';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

@Controller('scoring')
@Roles(...MANAGEMENT_ROLES)
export class ScoringController {
  constructor(private readonly scoringService: ScoringService) {}

  /**
   * GET /scoring/config — Get scoring config (weights) for current tenant.
   */
  @Get('config')
  async getConfig() {
    return this.scoringService.getConfig();
  }

  /**
   * PATCH /scoring/config — Update scoring config (weights).
   */
  @Patch('config')
  async updateConfig(@Body() body: Record<string, any>) {
    return this.scoringService.updateConfig(body);
  }

  /**
   * GET /scoring/persons/:personId — Get score for a specific person.
   * `{ score: null }` when the person has none yet: not having been scored is not an error.
   */
  @Get('persons/:personId')
  async getPersonScore(@Param('personId') personId: string) {
    return { score: (await this.scoringService.getPersonScore(personId)) ?? null };
  }

  /**
   * PUT /scoring/persons/:personId — Create or update score for a person.
   */
  @Put('persons/:personId')
  async upsertPersonScore(
    @Param('personId') personId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.scoringService.upsertPersonScore(personId, body);
  }
}
