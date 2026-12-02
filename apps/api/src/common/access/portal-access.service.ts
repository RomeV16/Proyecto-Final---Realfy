import { Injectable } from '@nestjs/common';
import { PersonRole, type PortalAccessKinds } from '@realfy/shared';
import { PrismaService } from '../prisma/prisma.service';

/**
 * A qué portal accede una persona. No se guarda: se deduce de sus datos en cada pedido, así que no se desincroniza
 * cuando termina un contrato o se vende una propiedad.
 *
 * - `inquilino`: es inquilina de algún contrato que no esté en borrador (la misma regla del portal del inquilino).
 * - `titular`: tiene una titularidad vigente de una propiedad, es locadora vigente de un contrato que no esté en
 *   borrador, o tiene algún estado de cuenta emitido (cubre a quien dejó de ser titular pero todavía puede consultarlos).
 *
 * Lee con el cliente sin filtro de inmobiliaria pero siempre con la inmobiliaria explícita: sirve también a la página
 * pública de activación, que no tiene contexto de pedido del personal.
 */
@Injectable()
export class PortalAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async accessFor(personId: string, tenantId: string, at: Date = new Date()): Promise<PortalAccessKinds> {
    const db = this.prisma.baseClient;
    const notDraft = { status: { not: 'Borrador' as const } };
    const [tenancy, ownership, lessor, statement] = await Promise.all([
      db.contractPerson.findFirst({
        where: { tenantId, personId, role: PersonRole.Inquilino, contract: notDraft },
        select: { id: true },
      }),
      db.propertyOwnership.findFirst({
        where: {
          tenantId,
          personId,
          AND: [{ OR: [{ since: null }, { since: { lte: at } }] }, { OR: [{ until: null }, { until: { gt: at } }] }],
          // La propiedad es una relación a-uno, que la eliminación lógica no filtra.
          property: { deletedAt: null },
        },
        select: { id: true },
      }),
      db.contractLessor.findFirst({
        where: {
          tenantId,
          personId,
          validFrom: { lte: at },
          OR: [{ validTo: null }, { validTo: { gt: at } }],
          contract: notDraft,
        },
        select: { id: true },
      }),
      db.ownerStatement.findFirst({
        where: { tenantId, personId, status: { in: ['Emitido', 'Enviado'] } },
        select: { id: true },
      }),
    ]);
    return { inquilino: !!tenancy, titular: !!(ownership || lessor || statement) };
  }

  /** El portal de la persona en una palabra para el correo: «portal de inquilinos», «portal de titulares» o «portal de clientes». */
  portalName(access: PortalAccessKinds): string {
    if (access.inquilino && access.titular) return 'portal de clientes';
    return access.titular ? 'portal de titulares' : 'portal de inquilinos';
  }
}
