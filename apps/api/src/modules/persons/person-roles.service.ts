import { PersonRole } from '@realfy/shared';
import { includeDeleted } from '../../common/prisma/soft-delete';

/** Lo mínimo que `ensureRole` necesita de un cliente de Prisma o de una transacción. */
interface RoleClient {
  person: { findFirst(args: any): Promise<{ tenantId: string } | null> };
  personRoleAssignment: { findFirst(args: any): Promise<{ deletedAt: Date | null } | null>; upsert(args: any): Promise<any> };
}

/**
 * Asegura que la persona tenga el rol: lo crea si falta, lo reactiva si estaba
 * quitado (eliminación lógica, ADR-0020: el único persona y rol es completo, así
 * que vuelve la misma fila) y no hace nada si ya está. Es la única forma de
 * etiquetar a una persona con un rol; la usan el alta de consultas, de
 * proveedores, de contratos y la asignación manual.
 *
 * `tx` puede ser el cliente base o una transacción: la inmobiliaria se toma de
 * la persona, no del contexto de la petición, para que funcione también donde
 * no hay petición (el formulario público).
 */
export async function ensureRole(
  tx: RoleClient,
  personId: string,
  role: PersonRole,
  extra: { guarantorForPersonId?: string | null } = {},
) {
  // También una persona eliminada: reenviar un conjunto (los locadores de un contrato) que
  // conserva su fila no es un vínculo nuevo, y el rol ya lo tenía. Los vínculos nuevos se
  // validan antes con assertPersonsActive.
  const person = await tx.person.findFirst({
    where: { id: personId, ...includeDeleted() },
    select: { tenantId: true },
  });
  if (!person) throw new Error(`ensureRole: person ${personId} not found`);

  // Si el rol ya existe vivo y no se pide cambiar el garante, no se escribe: tomar el rol en cada alta de contrato o
  // de locador bloquearía la fila dentro de transacciones largas.
  const existing = await tx.personRoleAssignment.findFirst({
    where: { personId, role, ...includeDeleted() },
    select: { id: true, deletedAt: true, guarantorForPersonId: true },
  });
  if (existing && !existing.deletedAt && extra.guarantorForPersonId === undefined) return existing;

  return tx.personRoleAssignment.upsert({
    where: { personId_role: { personId, role } },
    create: {
      personId,
      role,
      tenantId: person.tenantId,
      guarantorForPersonId: extra.guarantorForPersonId ?? null,
    },
    // Reactiva un rol quitado; en uno vivo no cambia nada. El garante, si se indica, es el de la asignación nueva.
    update: {
      deletedAt: null,
      deletedById: null,
      ...(extra.guarantorForPersonId !== undefined ? { guarantorForPersonId: extra.guarantorForPersonId } : {}),
    },
  });
}
