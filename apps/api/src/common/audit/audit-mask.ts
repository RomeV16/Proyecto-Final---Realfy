import type { ReadResource } from '@realfy/shared';
import { fieldsToMask, maskFields } from '../read-policy/mask';

/** Recursos cuyo contenido puede quedar dentro de `changes` de la auditoría. */
export const AUDIT_MASKABLE_RESOURCES: readonly ReadResource[] = [
  'persons.document',
  'persons.bankAccounts',
  'contracts.commission',
];

/** Campos de la fila de una cuenta bancaria que `mask.ts` no cubre (la respuesta de personas usa otros nombres). */
const BANK_ACCOUNT_ROW_FIELDS = ['alias', 'holder'];

/** Campos de la comisión de un contrato, cuando va como fila (`before`/`after`) o como cuerpo del pedido. */
const COMMISSION_ROW_FIELDS = ['percentage', 'fixedAmount', 'adminFee', 'repairMgmtFeePct'];

function looksLikeCommission(entity: string, changes: unknown): boolean {
  if (entity === 'ContractCommission') return true;
  const body = changes as Record<string, unknown> | null;
  return !!body && typeof body === 'object' && ('repairMgmtFeePct' in body || 'adminFee' in body);
}

/**
 * Aplica a lo guardado en una fila de auditoría el mismo enmascarado por recurso que
 * usa el resto de la API: los datos se guardan completos y se tapan al leerlos según la
 * política de lectura del rol de quien consulta (`restricted`: recursos que no puede leer).
 */
export function maskAuditChanges<T>(entity: string, changes: T, restricted: readonly ReadResource[]): T {
  if (!restricted.length || changes == null) return changes;
  const fields = fieldsToMask(restricted);
  if (restricted.includes('persons.bankAccounts')) for (const f of BANK_ACCOUNT_ROW_FIELDS) fields.add(f);
  if (restricted.includes('contracts.commission') && looksLikeCommission(entity, changes)) {
    for (const f of COMMISSION_ROW_FIELDS) fields.add(f);
  }
  return maskFields(changes, fields);
}
