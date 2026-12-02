import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../../common/tenant/tenant-context.service';

/**
 * De quién ve los datos la sesión del portal de titulares. Hoy es una sola persona: la del token. El `personId`
 * sale siempre de la sesión, nunca de la ruta ni de la consulta. Todas las rutas del portal del titular piden las
 * personas por acá, así que sumar apoderados (que ven lo de la persona que representan) no toca los endpoints.
 */
@Injectable()
export class OwnerScopeService {
  constructor(private readonly tenantContext: TenantContextService) {}

  /** Personas cuyo portal ve la sesión. */
  personIds(): string[] {
    return [this.sessionPersonId()];
  }

  /** La persona de la sesión (la titular cuya cuenta se consulta). */
  sessionPersonId(): string {
    const personId = this.tenantContext.getPersonId();
    if (!personId) {
      throw new ForbiddenException({ error: 'PORTAL_NO_PERSON', message: 'No person context found for portal request' });
    }
    return personId;
  }

  /** Titularidades vigentes hoy (ya empezadas y no vencidas; la baja lógica la filtra el cliente); la propiedad eliminada tampoco cuenta. */
  ownershipWhere(at: Date = new Date()): Prisma.PropertyOwnershipWhereInput {
    return {
      personId: { in: this.personIds() },
      AND: [{ OR: [{ since: null }, { since: { lte: at } }] }, { OR: [{ until: null }, { until: { gt: at } }] }],
      property: { deletedAt: null },
    };
  }

  /** Locadores vigentes hoy de un contrato en curso (ni borrador ni terminado) de una propiedad no eliminada. */
  lessorWhere(at: Date = new Date()): Prisma.ContractLessorWhereInput {
    return {
      personId: { in: this.personIds() },
      validFrom: { lte: at },
      AND: [{ OR: [{ validTo: null }, { validTo: { gt: at } }] }],
      contract: { status: { not: 'Borrador' }, isActive: true, property: { deletedAt: null } },
    };
  }
}
