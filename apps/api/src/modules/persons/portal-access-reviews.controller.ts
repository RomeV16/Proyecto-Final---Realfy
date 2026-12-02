import { Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { assertSameSiteJson } from '../../common/auth/same-site-json';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';
import { Roles } from '../../common/auth/roles.decorator';
import { PersonPortalAccessService } from './person-portal-access.service';
import { PortalAccessReviewService } from './portal-access-review.service';

/**
 * Personas que siguen con acceso al portal sin contrato vivo (inquilino) ni propiedad (titular). La inmobiliaria decide
 * por cada una: «Mantener acceso» o «Quitar acceso». Admin y Gerente.
 */
@Controller('portal-access-reviews')
export class PortalAccessReviewsController {
  constructor(
    private readonly reviews: PortalAccessReviewService,
    private readonly portalAccess: PersonPortalAccessService,
  ) {}

  /** GET /portal-access-reviews — Las revisiones que esperan decisión. */
  @Roles(...MANAGEMENT_ROLES)
  @Get()
  async list() {
    return { items: await this.reviews.listPending() };
  }

  /** POST /portal-access-reviews/:id/keep — «Mantener acceso»: la decisión se recuerda. */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/keep')
  @HttpCode(200)
  async keep(@Param('id') id: string, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.portalAccess.keepReviewedAccess(id);
  }

  /** POST /portal-access-reviews/:id/revoke — «Quitar acceso»: desactiva el acceso al portal, con bitácora. */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/revoke')
  @HttpCode(200)
  async revoke(@Param('id') id: string, @Req() req: Request) {
    assertSameSiteJson(req);
    return this.portalAccess.revokeReviewedAccess(id);
  }
}
