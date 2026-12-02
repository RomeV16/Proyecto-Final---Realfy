import { ForbiddenException, Injectable } from '@nestjs/common';
import type { PersonDocumentKind } from '@prisma/client';
import { PortalAccessService } from '../../common/access/portal-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { audiencesOf } from './portal-files.service';

/** Lo que el portal muestra de un documento compartido: nunca el nombre original, la clave ni una dirección del almacén. */
export interface PortalDocumentView {
  /** Id del archivo: es el que se pasa a `GET /portal/files/:id`. */
  id: string;
  kind: PersonDocumentKind;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
}

/**
 * Documentos que el personal compartió con la persona del portal (ADR-0024, S4). Hoy son los de su propia ficha cuya
 * audiencia (`Inquilino`, `Propietario`) coincide con un portal al que accede; nunca los de otra persona, aunque sea
 * la otra parte de su contrato. La apertura la decide `FileAccessPolicy` de nuevo en `GET /portal/files/:id`.
 */
@Injectable()
export class PortalDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly portalAccess: PortalAccessService,
  ) {}

  async list(): Promise<PortalDocumentView[]> {
    const personId = this.tenantContext.getPersonId();
    const tenantId = this.tenantContext.getTenantId();
    if (!personId || !tenantId) {
      throw new ForbiddenException({ error: 'PORTAL_NO_PERSON', message: 'No person context found for portal request' });
    }
    const audiences = audiencesOf(await this.portalAccess.accessFor(personId, tenantId));
    if (audiences.length === 0) {
      throw new ForbiddenException({ error: 'PORTAL_ACCESS_DENIED', message: 'This portal section is not available to you' });
    }
    const docs = await this.prisma.client.personDocument.findMany({
      where: {
        tenantId,
        personId,
        person: { deletedAt: null },
        file: { is: { deletedAt: null, status: 'Listo', purpose: 'PersonDocument', ownerId: personId, sharedWith: { hasSome: audiences } } },
      },
      select: { kind: true, uploadedAt: true, file: { select: { id: true, mimeType: true, sizeBytes: true } } },
      orderBy: [{ uploadedAt: 'desc' }, { id: 'asc' }],
    });
    return docs.flatMap((d) =>
      d.file ? [{ id: d.file.id, kind: d.kind, mimeType: d.file.mimeType, sizeBytes: d.file.sizeBytes, uploadedAt: d.uploadedAt }] : [],
    );
  }
}
