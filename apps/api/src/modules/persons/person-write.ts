import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cuitDigits } from '@realfy/shared';
import { cuitIndex, dniIndexes } from '../../common/pii/identity-index';
import { dniKey } from '../../common/pii/identity-keys';
import { rethrowExternalRefConflict } from '../../common/validation/external-ref';

/**
 * Columnas de `Person` que un pedido puede escribir. Todo lo que llega a Prisma
 * como datos de una persona pasa por esta lista: ni un campo desconocido ni una
 * relación anidada (`roles`, `bankAccounts`, `portalCredential`…) la atraviesa,
 * aunque el cuerpo ya haya pasado por un esquema.
 */
export const PERSON_WRITABLE_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'phone2',
  'cuit',
  'fiscalCondition',
  'personType',
  'dni',
  'address',
  'maritalStatus',
  'nationality',
  'payoutMethod',
  'externalRef',
  'notes',
] as const;

export type PersonWritableField = (typeof PERSON_WRITABLE_FIELDS)[number];

/** Copia solo los campos permitidos y presentes (`undefined` no se escribe). */
export function pickPersonFields(data: Record<string, unknown>): Partial<Record<PersonWritableField, any>> {
  const out: Partial<Record<PersonWritableField, any>> = {};
  for (const key of PERSON_WRITABLE_FIELDS) {
    if (data[key] !== undefined) out[key] = data[key];
  }
  return out;
}

/** Lo mínimo que hace falta de un cliente de Prisma (o de una transacción) para la consulta. */
interface RawClient {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
}

/** La identidad ya es de una ficha suprimida a pedido de su titular: no se restaura ni se carga otra con ese documento. */
export const identityErased = () =>
  new ConflictException({
    error: 'PERSON_IDENTITY_ERASED',
    message: 'Ese documento corresponde a una persona que pidió la supresión de sus datos: no se puede restaurar ni cargar de nuevo. Consultá con el responsable de datos.',
  });

const cuitTaken = (existingPersonId: string | null) =>
  new ConflictException({
    error: 'PERSON_CUIT_EXISTS',
    message: 'Another person in your organization already has that CUIT/CUIL',
    ...(existingPersonId ? { personId: existingPersonId } : {}),
  });

const dniTaken = (existingPersonId: string | null) =>
  new ConflictException({
    error: 'PERSON_DNI_EXISTS',
    message: 'Another person in your organization already has that DNI',
    ...(existingPersonId ? { personId: existingPersonId } : {}),
  });

/** Nombres de los dos índices únicos parciales de identidad (migración `identidad_cifrada_unicos`). */
const CUIT_UNIQUE_INDEX = 'persons_cuitBidx_unique';
const DNI_UNIQUE_INDEX = 'persons_dniBidx_unique';

/** True si el CUIT del pedido tiene otros dígitos que el guardado (con o sin guiones es el mismo). */
export function cuitDigitsChanged(current: string | null | undefined, next: string | null | undefined): boolean {
  return (current ? cuitDigits(current) : '') !== (next ? cuitDigits(next) : '');
}

const cuitOfDeleted = (personId: string) =>
  new ConflictException({
    error: 'PERSON_CUIT_BELONGS_TO_DELETED',
    message: 'A deleted person already uses that CUIT/CUIL: restore it instead of creating a duplicate',
    personId,
  });

/**
 * Rechaza el CUIT que otra persona de la inmobiliaria ya tiene. Compara por el índice ciego del CUIT (los 11 dígitos), así
 * que alcanza al mismo número escrito con o sin guiones aunque lo guardado esté en otra forma. Cuenta también a las
 * personas eliminadas (ADR-0020): el único `(tenantId, cuitBidx)` las incluye y no se carga un duplicado. Si el dueño
 * está vivo responde `PERSON_CUIT_EXISTS`; si está eliminado, `PERSON_CUIT_BELONGS_TO_DELETED` con su id, para ofrecer
 * restaurarlo.
 */
export async function assertCuitAvailable(
  db: RawClient,
  tenantId: string,
  cuit: string | null | undefined,
  exceptPersonId?: string,
  currentCuit?: string | null,
): Promise<void> {
  if (!cuit) return;
  // Una ficha con un CUIT repetido de antes se puede seguir editando: solo se controla si los dígitos cambian.
  if (exceptPersonId && !cuitDigitsChanged(currentCuit, cuit)) return;
  const index = await cuitIndex(db as never, tenantId, cuit);
  if (!index) return;
  const rows = await db.$queryRaw<{ id: string; deletedAt: Date | null; erasedAt: Date | null }[]>(Prisma.sql`
    -- incluye eliminados: el CUIT es único también entre lo eliminado; el vivo tiene prioridad.
    SELECT id, "deletedAt", "erasedAt" FROM persons
    WHERE "tenantId" = ${tenantId}
      AND "cuitBidx" = ${index}
      ${exceptPersonId ? Prisma.sql`AND id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY ("deletedAt" IS NOT NULL), "identityConflict", id
    LIMIT 1`);
  if (rows.length > 0 && rows[0].erasedAt) throw identityErased();
  if (rows.length > 0) throw rows[0].deletedAt ? cuitOfDeleted(rows[0].id) : cuitTaken(rows[0].id);
}

/**
 * Rechazos de un alta o un cambio que identifican a otra persona por un documento del pedido, con el aviso que recibe
 * en su lugar quien no puede leer documentos: los de una persona eliminada (traen su id para ofrecer restaurarla), el
 * CUIT de otra persona viva y el de un proveedor que ya existe.
 */
const DOCUMENT_OWNER_ERRORS: Record<string, string> = {
  PERSON_CUIT_BELONGS_TO_DELETED: 'Ya existe una persona eliminada con ese dato. Pedile a un Admin o a un Gerente que la restaure.',
  PERSON_DNI_BELONGS_TO_DELETED: 'Ya existe una persona eliminada con ese dato. Pedile a un Admin o a un Gerente que la restaure.',
  PERSON_DNI_EXISTS: 'Ya hay otra persona con ese DNI. Pedile a un Admin o a un Gerente que la busque.',
  PERSON_CUIT_EXISTS: 'Ya hay otra persona con ese CUIT/CUIL. Pedile a un Admin o a un Gerente que la busque.',
  PROVIDER_ALREADY_EXISTS: 'Ya hay un proveedor con ese CUIT. Pedile a un Admin o a un Gerente que lo busque.',
  PERSON_RESTORE_CONFLICT: 'Otra persona activa ya tiene ese CUIT. Pedile a un Admin o a un Gerente que lo resuelva.',
};

/**
 * La persona viva con el mismo DNI que avisa una restauración (`dniTwin`), sin decir quién es a un rol que no puede
 * leer documentos: queda el aviso de que hay otra, sin su id ni su nombre.
 */
export function dniTwinForReader<T extends { dniTwin: { id: string; name: string } | null }>(
  summary: T,
  canReadDocuments: boolean,
): Omit<T, 'dniTwin'> & { dniTwin: { id: string | null; name: string | null } | null } {
  if (canReadDocuments || !summary.dniTwin) return summary;
  return { ...summary, dniTwin: { id: null, name: null } };
}

/**
 * Corre el alta o el cambio y, si se rechaza porque el CUIT o el DNI es de otra persona (viva o eliminada), a quien
 * no puede leer documentos según la política de lectura de la inmobiliaria le saca el id de esa persona: el 409 solo
 * le dice que se lo pida a un Admin o a un Gerente. Así el alta no sirve para confirmar de quién es un documento.
 */
export async function hideDocumentOwnerUnlessReadable<T>(run: () => Promise<T>, canReadDocuments: () => Promise<boolean>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const body = (err as { response?: { error?: string } })?.response;
    const message = body?.error ? DOCUMENT_OWNER_ERRORS[body.error] : undefined;
    if (err instanceof ConflictException && message && !(await canReadDocuments())) {
      throw new ConflictException({ error: body!.error, message });
    }
    // La advertencia por un DNI (mismo DNI con otro CUIL) tampoco dice de quién es a quien no lee documentos.
    if (err instanceof ConflictException && body?.error === 'PERSON_POSSIBLE_DUPLICATE' && !(await canReadDocuments())) {
      const warnings = (body as { warnings?: { field?: string }[] }).warnings ?? [];
      throw new ConflictException({
        ...body,
        warnings: warnings.map((w) => (w.field === 'dni' ? { ...w, personId: null, displayName: null, roles: [] } : w)),
      });
    }
    throw err;
  }
}

/**
 * Campos de documento que la política de lectura le puede ocultar a un rol (`persons.document`). Los datos bancarios
 * (`bankName`, `cbu`, `bankAlias`) no se editan por el PATCH de la persona ni del proveedor: se rechazan siempre.
 */
const DOCUMENT_FIELDS = ['dni', 'cuit'] as const;

/**
 * Edición de un rol al que la política le oculta los documentos (regla 22): le llegaron enmascarados, así que lo que
 * mande en `dni` o `cuit` no es una decisión informada.
 * - La ficha no tiene ese documento: puede cargarlo; vacío o nulo no cambia nada (se ignora).
 * - La ficha ya lo tiene: si el pedido no trae el campo se conserva; si lo trae, con cualquier valor (igual, distinto,
 *   vacío o nulo), 403 `DOCUMENT_READ_REQUIRED`. No se compara con el guardado: una respuesta distinta según el valor
 *   serviría de oráculo para adivinar el documento oculto.
 * Devuelve los campos ignorados.
 */
export function guardBlindDocumentWrites(
  data: Record<string, unknown>,
  existing: Partial<Record<'dni' | 'cuit', string | null>>,
  canReadDocuments: boolean,
): string[] {
  if (canReadDocuments) return [];
  const ignored: string[] = [];
  for (const field of DOCUMENT_FIELDS) {
    if (!(field in data)) continue;
    const value = data[field];
    const empty = value === null || (typeof value === 'string' && value.trim() === '');
    const stored = existing[field];
    if (!stored) {
      if (empty) {
        delete data[field];
        ignored.push(field);
      }
      continue;
    }
    throw new ForbiddenException({
      error: 'DOCUMENT_READ_REQUIRED',
      message: 'Para cambiar, borrar o confirmar el DNI o el CUIT de una ficha hace falta poder leerlos.',
      field,
    });
  }
  return ignored;
}

/**
 * Primera clave del bloqueo de aviso de dos claves de {@link lockCuitIndex}: propia de este uso. La caja y la emisión
 * usan la forma de una clave (`pg_advisory_xact_lock(bigint)`), que Postgres guarda en otro espacio: no se pisan.
 */
export const PERSON_CUIT_LOCK_CLASS = 20261130;

/**
 * Bloqueo de aviso, hasta el fin de la transacción, por inmobiliaria e índice ciego del CUIT. Lo toma la restauración de
 * una persona antes de buscar otra viva con el mismo CUIT: dos restauraciones simultáneas de dos fichas eliminadas con el
 * mismo CUIT se turnan y la segunda ve viva a la primera. La clave del bloqueo es el índice, no el número: el CUIT no viaja
 * en los parámetros.
 *
 * El alta y el cambio de CUIT no lo necesitan: comparan contra todas las fichas, también las eliminadas
 * ({@link assertCuitAvailable}), así que siempre encuentran a la que se restaura; y dos altas a la vez chocan con el
 * único `(tenantId, cuitBidx)`.
 */
export async function lockCuitIndex(tx: RawClient, tenantId: string, cuitBidx: string | null | undefined): Promise<void> {
  if (!cuitBidx) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(${PERSON_CUIT_LOCK_CLASS}::int, hashtext(${tenantId} || ':cuit:' || ${cuitBidx}))::text`,
  );
}

/**
 * Rechaza el DNI de una persona eliminada de la inmobiliaria (ADR-0020, decisión del responsable de producto):
 * en lugar de cargar otra ficha de la misma persona, se ofrece restaurarla (409
 * `PERSON_DNI_BELONGS_TO_DELETED` con su id). Compara por el índice ciego del DNI propio. Si una persona viva ya lo tiene,
 * este control no dice nada (el alta lo decide con {@link assertDniAvailable}). Las personas unidas con otra no cuentan,
 * porque no se restauran. Al editar solo se controla si la clave del DNI cambia.
 */
export async function assertDniNotOfDeleted(
  db: RawClient,
  tenantId: string,
  dni: string | null | undefined,
  exceptPersonId?: string,
  currentDni?: string | null,
): Promise<void> {
  const key = dniKey(dni);
  if (!key) return;
  if (exceptPersonId && dniKey(currentDni) === key) return;
  const [index] = await dniIndexes(db as never, tenantId, [key]);
  const rows = await db.$queryRaw<{ id: string; deletedAt: Date | null; erasedAt: Date | null }[]>(Prisma.sql`
    -- incluye eliminados: el DNI de una eliminada se ofrece restaurar; la viva tiene prioridad.
    SELECT id, "deletedAt", "erasedAt" FROM persons
    WHERE "tenantId" = ${tenantId}
      AND ("dniBidx" = ${index} OR "cuilDniBidx" = ${index})
      AND ("deletedAt" IS NULL OR "mergedIntoId" IS NULL)
      ${exceptPersonId ? Prisma.sql`AND id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY ("deletedAt" IS NOT NULL), id
    LIMIT 1`);
  if (rows.length > 0 && rows[0].erasedAt) throw identityErased();
  if (rows.length > 0 && rows[0].deletedAt) {
    throw new ConflictException({
      error: 'PERSON_DNI_BELONGS_TO_DELETED',
      message: 'A deleted person already uses that DNI: restore it instead of creating a duplicate',
      personId: rows[0].id,
    });
  }
}

/**
 * Datos de la edición: si el CUIT que manda el formulario tiene los mismos dígitos que el guardado no se
 * reescribe (escribirlo en la forma única podría chocar con otra ficha histórica del mismo número).
 */
export function withoutUnchangedCuit<T extends { cuit?: string | null }>(data: T, currentCuit: string | null | undefined): T {
  if (data.cuit === undefined || cuitDigitsChanged(currentCuit, data.cuit)) return data;
  const { cuit: _unchanged, ...rest } = data;
  return rest as T;
}

const uniqueTargets = (err: unknown): string[] => {
  const e = err as { code?: string; meta?: { target?: unknown; constraint?: unknown }; message?: string };
  if (e?.code !== 'P2002') return [];
  const target = e.meta?.target ?? e.meta?.constraint;
  const targets = Array.isArray(target) ? target.map(String) : [String(target ?? '')];
  // Un índice que Prisma no modela puede llegar solo en el texto del error.
  if (typeof e.message === 'string') for (const name of [CUIT_UNIQUE_INDEX, DNI_UNIQUE_INDEX]) if (e.message.includes(name)) targets.push(name);
  return targets;
};

/** True si el error es el de un CUIT que otra persona ya tiene (el control previo o el índice único). */
export function isCuitConflict(err: unknown): boolean {
  const e = err as { response?: { error?: string } };
  if (e?.response?.error === 'PERSON_CUIT_EXISTS' || e?.response?.error === 'PERSON_CUIT_BELONGS_TO_DELETED') return true;
  return uniqueTargets(err).some((t) => t.includes('cuit'));
}

/** True si el error es la violación de uno de los dos únicos parciales de identidad (por el nombre del índice o de sus columnas). */
export const isIdentityIndexConflict = (err: unknown): boolean =>
  uniqueTargets(err).some((t) => t.includes('cuitBidx') || t.includes('dniBidx'));

/**
 * Traduce las violaciones de los índices únicos de la persona (CUIT, DNI, referencia externa) al 409 que corresponde. Los
 * dos únicos de identidad no dicen de quién es el valor: quien quiera el id vuelve a consultar con
 * {@link assertCuitAvailable} y `assertDniAvailable` antes (ver `rethrowIdentityConflict`).
 */
export function rethrowPersonConflict(err: unknown, entity: string): never {
  const targets = uniqueTargets(err);
  if (targets.some((t) => t.includes('cuit'))) throw cuitTaken(null);
  if (targets.some((t) => t.includes('dniBidx'))) throw dniTaken(null);
  return rethrowExternalRefConflict(err, entity);
}
