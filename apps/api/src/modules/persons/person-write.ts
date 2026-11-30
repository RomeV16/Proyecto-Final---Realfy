import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cuitDigits } from '@realfy/shared';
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

const cuitTaken = (existingPersonId: string | null) =>
  new ConflictException({
    error: 'PERSON_CUIT_EXISTS',
    message: 'Another person in your organization already has that CUIT/CUIL',
    ...(existingPersonId ? { personId: existingPersonId } : {}),
  });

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
 * Rechaza el CUIT que otra persona de la inmobiliaria ya tiene. Compara los 11
 * dígitos, así que alcanza al mismo número escrito con o sin guiones aunque lo
 * guardado todavía no esté en la forma única. Cuenta también a las personas
 * eliminadas (ADR-0020): el índice único `(tenantId, cuit)` las incluye y no se carga
 * un duplicado. Si el dueño está vivo responde `PERSON_CUIT_EXISTS`; si está eliminado,
 * `PERSON_CUIT_BELONGS_TO_DELETED` con su id, para ofrecer restaurarlo.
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
  const digits = cuitDigits(cuit);
  const rows = await db.$queryRaw<{ id: string; deletedAt: Date | null }[]>(Prisma.sql`
    -- incluye eliminados: el CUIT es único también entre lo eliminado; el vivo tiene prioridad.
    SELECT id, "deletedAt" FROM persons
    WHERE "tenantId" = ${tenantId}
      AND cuit IS NOT NULL
      AND regexp_replace(cuit, '[^0-9]', '', 'g') = ${digits}
      ${exceptPersonId ? Prisma.sql`AND id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY ("deletedAt" IS NOT NULL), id
    LIMIT 1`);
  if (rows.length > 0) throw rows[0].deletedAt ? cuitOfDeleted(rows[0].id) : cuitTaken(rows[0].id);
}

/** Un DNI con menos dígitos no identifica a nadie (un dato de relleno): no se compara. */
const MIN_DNI_DIGITS = 6;

/**
 * Rechaza el DNI de una persona eliminada de la inmobiliaria (ADR-0020, decisión del responsable de producto):
 * en lugar de cargar otra ficha de la misma persona, se ofrece restaurarla (409
 * `PERSON_DNI_BELONGS_TO_DELETED` con su id). El DNI no es único: si una persona viva ya lo tiene, el alta sigue
 * como antes (la calidad de datos avisa del duplicado). Las personas unidas con otra no cuentan, porque no se
 * restauran. Al editar solo se controla si los dígitos cambian.
 */
export async function assertDniNotOfDeleted(
  db: RawClient,
  tenantId: string,
  dni: string | null | undefined,
  exceptPersonId?: string,
  currentDni?: string | null,
): Promise<void> {
  const digits = (dni ?? '').replace(/\D/g, '');
  if (digits.length < MIN_DNI_DIGITS) return;
  if (exceptPersonId && (currentDni ?? '').replace(/\D/g, '') === digits) return;
  const rows = await db.$queryRaw<{ id: string; deletedAt: Date | null }[]>(Prisma.sql`
    -- incluye eliminados: el DNI de una eliminada se ofrece restaurar; la viva tiene prioridad.
    SELECT id, "deletedAt" FROM persons
    WHERE "tenantId" = ${tenantId}
      AND dni IS NOT NULL
      AND regexp_replace(dni, '[^0-9]', '', 'g') = ${digits}
      AND ("deletedAt" IS NULL OR "mergedIntoId" IS NULL)
      ${exceptPersonId ? Prisma.sql`AND id <> ${exceptPersonId}` : Prisma.empty}
    ORDER BY ("deletedAt" IS NOT NULL), id
    LIMIT 1`);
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

/** True si el error es el de un CUIT que otra persona ya tiene (el control previo o el índice único). */
export function isCuitConflict(err: unknown): boolean {
  const e = err as { code?: string; meta?: { target?: unknown }; response?: { error?: string } };
  if (e?.response?.error === 'PERSON_CUIT_EXISTS' || e?.response?.error === 'PERSON_CUIT_BELONGS_TO_DELETED') return true;
  const target = e?.meta?.target;
  const targets = Array.isArray(target) ? target.map(String) : [String(target ?? '')];
  return e?.code === 'P2002' && targets.some((t) => t.includes('cuit'));
}

/** Traduce las violaciones de los índices únicos de la persona (CUIT, referencia externa) al 409 que corresponde. */
export function rethrowPersonConflict(err: unknown, entity: string): never {
  const e = err as { code?: string; meta?: { target?: unknown } };
  const target = e?.meta?.target;
  const targets = Array.isArray(target) ? target.map(String) : [String(target ?? '')];
  if (e?.code === 'P2002' && targets.some((t) => t.includes('cuit'))) throw cuitTaken(null);
  return rethrowExternalRefConflict(err, entity);
}
