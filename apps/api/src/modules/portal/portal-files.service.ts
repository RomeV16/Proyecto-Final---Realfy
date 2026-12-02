import { ForbiddenException, Injectable } from '@nestjs/common';
import type { StoredFile } from '@prisma/client';
import type { PortalAccessKinds } from '@realfy/shared';
import { PortalAccessService } from '../../common/access/portal-access.service';
import { FileAccessService, type OpenedFile, type OpenRequest } from '../../common/files/file-access.service';
import type { PortalAudience, PortalFacts } from '../../common/files/file-access.policy';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { PortalTicketsService } from './portal-tickets.service';

/** Las audiencias de una persona: una por portal al que accede hoy (inquilino → `Inquilino`, titular → `Propietario`). */
export function audiencesOf(access: PortalAccessKinds): PortalAudience[] {
  return [...(access.inquilino ? ['Inquilino' as const] : []), ...(access.titular ? ['Propietario' as const] : [])];
}

/**
 * Apertura de archivos privados por el portal (`GET /portal/files/:id`, ADR-0024): las fotos y adjuntos de reclamos del
 * inquilino y los documentos de su propia ficha compartidos con su portal. La regla de quién abre qué es la de
 * `FileAccessPolicy`; acá se resuelven los hechos del negocio que necesita: de un adjunto de reclamo, si el reclamo le
 * es visible al inquilino (el que creó o el de su contrato que el personal abrió) y si el comentario es una nota
 * interna. Cualquier otro caso sale como un archivo que no existe.
 */
@Injectable()
export class PortalFilesService {
  constructor(
    private readonly access: FileAccessService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly tickets: PortalTicketsService,
    private readonly portalAccess: PortalAccessService,
  ) {}

  async open(request: OpenRequest): Promise<OpenedFile> {
    const personId = this.tenantContext.getPersonId();
    if (!personId) {
      throw new ForbiddenException({ error: 'PORTAL_NO_PERSON', message: 'No person context found for portal request' });
    }
    // El acceso se deduce de los datos en cada pedido: quien dejó de ser inquilino o titular no abre nada compartido.
    const tenantId = this.tenantContext.getTenantId();
    const audiences = tenantId ? audiencesOf(await this.portalAccess.accessFor(personId, tenantId)) : [];
    return this.access.openForPortal(request, { personId, audiences }, (file) => this.factsFor(file));
  }

  private async factsFor(file: StoredFile): Promise<PortalFacts> {
    if (file.purpose !== 'TicketPhoto') return {};
    const attachment = await this.prisma.client.ticketAttachment.findFirst({
      where: { fileId: file.id, comment: { ticketId: file.ownerId } },
      select: { comment: { select: { internalNote: true } } },
    });
    if (!attachment) return { ticket: { visible: false, internalNote: true } };
    return {
      ticket: {
        visible: await this.tickets.isVisibleToCurrentPerson(file.ownerId),
        internalNote: attachment.comment.internalNote,
      },
    };
  }
}
