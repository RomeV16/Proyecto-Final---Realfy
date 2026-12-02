import { Injectable, Logger } from '@nestjs/common';
import { PasswordResetRequestSchema } from '@realfy/shared';
import { AuditService } from '../../common/audit/audit.service';
import { AccessLinksService } from '../../common/access/access-links.service';
import { CommonEmailService } from '../../common/email/common-email.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { normalizeLoginEmail } from '../../common/auth/login-email';
import { parseOrThrow } from '../../common/validation/zod';

/** Enfriamiento por persona: con un restablecimiento vigente enviado hace menos que esto, el pedido no hace nada. */
export const RESET_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Restablecimiento de la contraseña del portal pedido por la propia persona (`POST /portal/auth/password-reset/request`).
 * Responde siempre lo mismo, exista o no el acceso: el llamador contesta 202. Si el acceso existe y está activo, emite un
 * enlace `PortalPasswordReset` (1 hora, un solo uso) y lo manda por correo transaccional al correo de acceso.
 *
 * - Tiene su propio presupuesto de envíos (`kind: 'reset'`, por inmobiliaria y global por día): agotarlo no frena las
 *   invitaciones. Si se alcanza, no se manda y tampoco se avisa, para no revelar nada.
 * - Un restablecimiento vencido se reemplaza por uno nuevo (el tope por enlace no bloquea para siempre) y, con uno vigente
 *   enviado hace menos de 5 minutos, el pedido no rota ni manda: nadie puede invalidarle a la persona el enlace que acaba
 *   de recibir.
 * - La respuesta no espera el trabajo: el pedido se valida y se contesta, y el resto (buscar la credencial, emitir, encolar)
 *   corre aparte. Así el tiempo de respuesta es el mismo exista o no el correo. Residual: bajo mucha carga el trabajo en
 *   segundo plano compite por la misma base, pero no se mide en la respuesta.
 */
@Injectable()
export class PortalPasswordResetService {
  private readonly logger = new Logger(PortalPasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly access: AccessLinksService,
    private readonly email: CommonEmailService,
    private readonly audit: AuditService,
  ) {}

  /** Valida el pedido (400 si está mal formado) y lo procesa aparte: la respuesta no depende de que la cuenta exista. */
  async request(data: unknown): Promise<void> {
    const { email } = parseOrThrow(PasswordResetRequestSchema, data, 'Invalid request');
    void this.process(email);
  }

  /** El trabajo del pedido. Nunca lanza: un tope alcanzado u otro error no se le cuenta a quien pide. */
  async process(rawEmail: string): Promise<void> {
    try {
      const credential = await this.prisma.baseClient.portalCredential.findFirst({
        where: { loginEmail: normalizeLoginEmail(rawEmail), isActive: true, person: { deletedAt: null } },
        select: { personId: true, tenantId: true, loginEmail: true },
      });
      if (!credential?.loginEmail) return;
      if (!this.email.isConfigured()) {
        this.logger.warn('Portal password reset requested but mail is not configured; nothing sent');
        return;
      }
      // El pedido es público y no trae inmobiliaria: se toma la de la credencial para que el enlace y el correo salgan con ella.
      this.tenantContext.setTenantId(credential.tenantId);
      const open = await this.access.findOpenForPerson(credential.personId, 'PortalPasswordReset');
      const recentlySent = open?.lastSentAt && open.expiresAt.getTime() > Date.now() && Date.now() - open.lastSentAt.getTime() < RESET_COOLDOWN_MS;
      if (recentlySent) return;
      const issued = await this.access.issuePortal(
        {
          tenantId: credential.tenantId,
          actorId: null,
          personId: credential.personId,
          email: credential.loginEmail,
          purpose: 'PortalPasswordReset',
        },
        { forSend: true, sendKind: 'reset' },
      );
      await this.access.send(issued, null);
      // En la bitácora queda que se pidió, sin el token ni el correo.
      await this.audit.record(this.prisma.baseClient, {
        action: 'UPDATE',
        entity: 'PortalCredential',
        entityId: credential.personId,
        tenantId: credential.tenantId,
        userId: null,
        metadata: { operation: 'portal-password-reset-request', personId: credential.personId, accessLinkId: issued.link.id },
      });
      this.logger.log(`Portal password reset requested: personId=${credential.personId}`);
    } catch (err) {
      this.logger.warn(`Portal password reset not sent: ${(err as Error).message}`);
    }
  }
}
