import { randomUUID } from 'node:crypto';
import { PersonRole, personName } from '@realfy/shared';
import type { PiiService } from '../../common/pii/pii.service';
import { defaultAccountForCreate } from './person-bank-fields';
import { ensureRole } from './person-roles.service';

type Bank = { bankName?: string | null; cbu?: string | null; bankAlias?: string | null } | null;

/**
 * La única escritura de una persona nueva: la fila con su identidad (CUIT y DNI en claro y cifrados, con sus índices,
 * siempre por `PiiService`), la cuenta predeterminada del atajo bancario y los roles, todo con el cliente de la
 * transacción que recibe. Quien llama decide antes si puede crearla (duplicados, confirmaciones, política de lectura) y
 * abre la transacción: así el alta de una persona, de un proveedor, de un interesado, de una consulta del formulario y
 * de una fila importada no pueden diferir en lo que guardan.
 */
export async function createPersonWithRoles<T = any>(
  tx: any,
  pii: PiiService,
  tenantId: string,
  fields: Record<string, any>,
  opts: { bank?: Bank; roles?: readonly PersonRole[]; extra?: Record<string, unknown> } = {},
): Promise<T> {
  // El id se define antes: va en los datos asociados del cifrado (CUIT, DNI y cuentas).
  const id = randomUUID();
  const identity = await pii.withIdentity(tx, tenantId, id, null, fields);
  const person = await tx.person.create({
    data: {
      ...identity,
      ...(opts.extra ?? {}),
      id,
      tenantId,
      bankAccounts: await defaultAccountForCreate(pii, tenantId, opts.bank ?? null, personName(fields as { firstName: string; lastName: string })),
    },
  });
  for (const role of new Set(opts.roles ?? [])) await ensureRole(tx, id, role);
  return person as T;
}
