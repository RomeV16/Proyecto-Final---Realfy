import { ConflictException, NotFoundException } from '@nestjs/common';
import { PersonRole } from '@realfy/shared';
import {
  assertPersonRemovable,
  assertProviderHasNoOpenWork,
  lockForRemoval,
} from '../../common/errors/assert-person-removable';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { includeDeleted, softDeleteData } from '../../common/prisma/soft-delete';
import { auditJson } from '../cash/cash.errors';
import { softDeletePerson } from '../persons/person-removal';

/**
 * Una persona es proveedor mientras tiene un perfil vivo y el rol `Proveedor`. El perfil eliminado
 * (la persona dejó de ser proveedor y sigue con otros roles) no cuenta, y la extensión no filtra las
 * relaciones a-uno, así que la condición va explícita.
 */
export const IS_PROVIDER = {
  providerProfile: { is: { deletedAt: null } },
  roles: { some: { role: PersonRole.Proveedor } },
};

/**
 * Proveedor visible en una ficha o un listado que también muestra lo eliminado: el de perfil vivo, o la persona
 * eliminada con su perfil (el perfil cae con ella, `softDeletePerson`). Una persona viva con el perfil dado de baja no
 * entra aunque le hayan vuelto a agregar el rol `Proveedor`. Va junto a `includeDeleted()`.
 */
export const IS_PROVIDER_OR_DELETED = {
  roles: { some: { role: PersonRole.Proveedor } },
  OR: [
    { providerProfile: { is: { deletedAt: null } } },
    { deletedAt: { not: null }, providerProfile: { isNot: null } },
  ],
};

/** Rol y perfil en cualquier estado: para decidir el error de una edición (409 si el perfil está dado de baja). */
export const HAS_PROVIDER_ROLE_AND_PROFILE = {
  roles: { some: { role: PersonRole.Proveedor } },
  providerProfile: { isNot: null },
};

/**
 * Proveedor vigente: persona viva (la extensión excluye lo eliminado), con el rol, y con un perfil que no está pausado ni eliminado. Es lo
 * que exige asignarle un ticket o pedirle un presupuesto.
 */
export const CURRENT_PROVIDER = {
  ...providerRoleAndProfile(),
};

/**
 * Lo mismo sin mirar a la persona: para distinguir una persona eliminada (409 `PERSON_INACTIVE`) de un
 * proveedor que no existe o está pausado (404). Va junto a `includeDeleted()`.
 */
export const PROVIDER_ROLE_AND_PROFILE = providerRoleAndProfile();

function providerRoleAndProfile() {
  return {
    roles: { some: { role: PersonRole.Proveedor } },
    providerProfile: { is: { isActive: true, deletedAt: null } },
  };
}

/**
 * Baja de un proveedor. Es la única: la usan `DELETE /providers/:id` y quitar el rol `Proveedor` desde la ficha de la
 * persona, con los mismos controles y la misma auditoría. Todo (bloqueo de la fila, controles, cambio y auditoría)
 * va en una transacción.
 *
 * - Si la persona solo es proveedor es la baja lógica de la persona (`softDeletePerson`, con todos sus bloqueos); la
 *   pausa del perfil no se toca.
 * - Si tiene otros roles el perfil recibe su propia marca de eliminación y se quita el rol: la persona sigue activa
 *   y deja de figurar como proveedor. Los contratos de la persona no lo impiden; el trabajo abierto sí.
 *
 * Volver a darlo de alta (por CUIT) reactiva el perfil.
 *
 * `profileOnly` (quitar el chip Proveedor desde la ficha de la persona) nunca elimina a la persona: los roles se
 * recalculan acá, dentro de la transacción y con la persona ya bloqueada, y si solo queda Proveedor responde 409
 * `LAST_ROLE_USE_PERSON_REMOVAL`. Así una quita simultánea de otro rol no la convierte en la baja de la persona.
 */
export async function removeProvider(
  prisma: PrismaService,
  audit: AuditService,
  ids: { tenantId: string; userId: string | null | undefined },
  personId: string,
  options: { profileOnly?: boolean } = {},
) {
  return prisma.client.$transaction(async (tx: any) => {
    await lockForRemoval(tx, 'persons', ids.tenantId, personId);
    const existing = await tx.person.findFirst({
      where: { id: personId, ...IS_PROVIDER },
      include: { providerProfile: true, roles: true },
    });
    if (!existing) {
      throw new NotFoundException({ error: 'PROVIDER_NOT_FOUND', message: `Provider ${personId} not found` });
    }

    const wholePerson = existing.roles.every((r: { role: string }) => r.role === PersonRole.Proveedor);
    if (wholePerson && options.profileOnly) {
      throw new ConflictException({
        error: 'LAST_ROLE_USE_PERSON_REMOVAL',
        message:
          'Proveedor es el único rol de la persona: para quitarlo, eliminá a la persona desde su ficha o al proveedor desde Proveedores.',
      });
    }

    if (wholePerson) {
      await assertPersonRemovable(tx, personId);
      await softDeletePerson(tx, personId, ids.userId, audit);
    } else {
      await assertProviderHasNoOpenWork(tx, personId);
      await tx.providerProfile.update({
        where: { id: existing.providerProfile.id },
        data: softDeleteData(ids.userId),
      });
      // El rol también se quita en forma lógica: darlo de alta otra vez por CUIT lo reactiva (`ensureRole`).
      await tx.personRoleAssignment.updateMany({
        where: { personId, role: PersonRole.Proveedor },
        data: softDeleteData(ids.userId),
      });
    }

    const after = await tx.person.findFirst({
      where: { id: personId, ...includeDeleted() },
      include: { providerProfile: true, roles: true },
    });
    await audit.record(tx, {
      action: 'DELETE',
      entity: wholePerson ? 'Person' : 'ProviderProfile',
      entityId: wholePerson ? personId : existing.providerProfile.id,
      before: auditJson(existing),
      after: auditJson(after),
      metadata: { operation: 'provider-delete', personId, scope: wholePerson ? 'person' : 'profile' },
    });
    return { deleted: true, scope: wholePerson ? ('person' as const) : ('profile' as const) };
  });
}
