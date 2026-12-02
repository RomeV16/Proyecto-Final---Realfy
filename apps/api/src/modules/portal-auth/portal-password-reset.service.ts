import { Injectable, Logger } from '@nestjs/common';
import { PasswordResetRequestSchema } from '@realfy/shared';
import { AccessLinksService } from '../../common/access/access-links.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { normalizeLoginEmail } from '../../common/auth/login-email';
import { parseOrThrow } from '../../common/validation/zod';

/**
 * Restablecimiento de la contraseña del portal pedido por la propia persona (`POST /portal/auth/password-reset/request`).
 * Responde siempre lo mismo, exista o no el acceso: el llamador contesta 202. Si el acceso existe y está activo, emite un
 * enlace `PortalPasswordReset` (1 hora, un solo uso) y lo manda por correo transaccional al correo de acceso. Los topes
 * de envío son los de las invitaciones (por enlace, por inmobiliaria y global): si se alcanzan, no se manda y tampoco se
 * avisa, para no revelar nada.
 */
@Injectable()
export class PortalPasswordResetService {
  private readonly logger = new Logger(PortalPasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly access: AccessLinksService,
    private readonly email: CommonEmailService,
  ) {}

  async request(data: unknown): Promise<void> {
    const { email } = parseOrThrow(PasswordResetRequestSchema, data, 'Invalid request');
    try {
      const credential = await this.prisma.baseClient.portalCredential.findFirst({
        where: { loginEmail: normalizeLoginEmail(email), isActive: true, person: { deletedAt: null } },
        select: { personId: true, tenantId: true, loginEmail: true },
      });
      if (!credential?.loginEmail) return;
      if (!this.email.isConfigured()) {
        this.logger.warn('Portal password reset requested but mail is not configured; nothing sent');
        return;
      }
      // El pedido es público y no trae inmobiliaria: se toma la de la credencial para que el enlace y el correo salgan con ella.
      this.tenantContext.setTenantId(credential.tenantId);
      const issued = await this.access.issuePortal(
        {
          tenantId: credential.tenantId,
          actorId: null,
          personId: credential.personId,
          email: credential.loginEmail,
          purpose: 'PortalPasswordReset',
        },
        { forSend: true },
      );
      await this.access.send(issued, null);
      this.logger.log(`Portal password reset requested: personId=${credential.personId}`);
    } catch (err) {
      // Un tope alcanzado u otro error no se le cuenta a quien pide: la respuesta es la misma.
      this.logger.warn(`Portal password reset not sent: ${(err as Error).message}`);
    }
  }
}
